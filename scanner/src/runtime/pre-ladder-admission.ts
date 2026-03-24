import { formatEther } from "viem";
import type { ChainConfig, PriceQuote, Route } from "neroflash-shared";
import type { Logger } from "pino";
import { quoteRoute } from "../execution/native-quoter";
import type { RejectedDirectCandidate } from "../core/route-finder";

const DEFAULT_SPOT_CHECK_LIMIT = 3;
const DEFAULT_SPOT_CHECK_COOLDOWN_MS = 60_000;
const spotCheckCooldowns = new Map<string, number>();

interface PreLadderAdmissionArgs {
  chain: ChainConfig;
  priceQuote: PriceQuote;
  rejectedDirectCandidates: RejectedDirectCandidate[];
  logger: Logger;
  scanCohort: string;
  flashAmountUsd: number;
  isPaperEconomicsExperiment: boolean;
}

function getSpotCheckLimit(): number {
  const parsed = Number(process.env.PRE_LADDER_SPOT_CHECK_LIMIT ?? DEFAULT_SPOT_CHECK_LIMIT);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_SPOT_CHECK_LIMIT;
}

function getSpotCheckCooldownMs(): number {
  const parsed = Number(process.env.PRE_LADDER_SPOT_CHECK_COOLDOWN_MS ?? DEFAULT_SPOT_CHECK_COOLDOWN_MS);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_SPOT_CHECK_COOLDOWN_MS;
}

function getCandidateLossWei(candidate: RejectedDirectCandidate): bigint {
  const grossProfitWei = candidate.secondOutputWei - candidate.flashAmountWei;
  return grossProfitWei < 0n ? -grossProfitWei : grossProfitWei;
}

export function selectSpotCheckCandidates(
  rejectedDirectCandidates: RejectedDirectCandidate[],
  limit = getSpotCheckLimit()
): RejectedDirectCandidate[] {
  return rejectedDirectCandidates
    .filter(candidate => candidate.rejectionReason === "second_output_lte_input" && candidate.routeForQuote)
    .sort((left, right) => {
      const lossDelta = getCandidateLossWei(left) - getCandidateLossWei(right);
      if (lossDelta === 0n) return left.pairKey.localeCompare(right.pairKey);
      return lossDelta < 0n ? -1 : 1;
    })
    .slice(0, limit);
}

function canRunSpotCheck(candidate: RejectedDirectCandidate): boolean {
  const cooldownMs = getSpotCheckCooldownMs();
  const key = [
    candidate.chain,
    candidate.pairKey,
    candidate.entryPoolAddress,
    candidate.exitPoolAddress,
    candidate.flashAmountWei.toString(),
  ].join(':');
  const lastRunAt = spotCheckCooldowns.get(key);
  const now = Date.now();
  if (lastRunAt && now - lastRunAt < cooldownMs) {
    return false;
  }
  spotCheckCooldowns.set(key, now);
  return true;
}

function getFinalQuotedOutput(route: Route, quotes: Awaited<ReturnType<typeof quoteRoute>>): bigint {
  if (quotes.length === 0) {
    return route.inputAmount;
  }
  return quotes[quotes.length - 1].amountOutQuoted;
}

export async function runPreLadderAdmissionAudit(
  args: PreLadderAdmissionArgs
): Promise<void> {
  const {
    chain,
    priceQuote,
    rejectedDirectCandidates,
    logger,
    scanCohort,
    flashAmountUsd,
    isPaperEconomicsExperiment,
  } = args;
  const selected = selectSpotCheckCandidates(rejectedDirectCandidates);

  if (selected.length === 0) {
    return;
  }

  for (const candidate of selected) {
    if (!candidate.routeForQuote || !canRunSpotCheck(candidate)) {
      continue;
    }

    try {
      const quotes = await quoteRoute(chain, {
        steps: candidate.routeForQuote.steps,
        inputAmount: candidate.routeForQuote.inputAmount,
      });
      const nativeOutputWei = getFinalQuotedOutput(candidate.routeForQuote, quotes);
      const nativeGrossProfitWei = nativeOutputWei - candidate.flashAmountWei;
      const heuristicGrossProfitWei = candidate.secondOutputWei - candidate.flashAmountWei;

      logger.info({
        event: "pre_ladder_native_audit",
        chain: candidate.chain,
        scanCohort,
        configuredFlashAmountUsd: flashAmountUsd,
        isPaperEconomicsExperiment,
        pairKey: candidate.pairKey,
        entryPoolAddress: candidate.entryPoolAddress,
        exitPoolAddress: candidate.exitPoolAddress,
        flashAmountWei: candidate.flashAmountWei.toString(),
        heuristicFirstOutputWei: candidate.firstOutputWei.toString(),
        heuristicSecondOutputWei: candidate.secondOutputWei.toString(),
        heuristicGrossProfitWei: heuristicGrossProfitWei.toString(),
        heuristicGrossProfitUsd: Number(formatEther(heuristicGrossProfitWei)) * priceQuote.price,
        nativeQuotedOutputWei: nativeOutputWei.toString(),
        nativeGrossProfitWei: nativeGrossProfitWei.toString(),
        nativeGrossProfitUsd: Number(formatEther(nativeGrossProfitWei)) * priceQuote.price,
        heuristicVsNativeDeltaWei: (nativeOutputWei - candidate.secondOutputWei).toString(),
        quoteSources: quotes.map(quote => quote.quoteSource),
        quoterAddresses: quotes.map(quote => quote.quoterAddress),
        rejectionReason: candidate.rejectionReason,
      }, "pre_ladder_native_audit: heuristic vs native comparison");
    } catch (error) {
      logger.info({
        event: "pre_ladder_native_audit",
        chain: candidate.chain,
        scanCohort,
        configuredFlashAmountUsd: flashAmountUsd,
        isPaperEconomicsExperiment,
        pairKey: candidate.pairKey,
        entryPoolAddress: candidate.entryPoolAddress,
        exitPoolAddress: candidate.exitPoolAddress,
        flashAmountWei: candidate.flashAmountWei.toString(),
        heuristicFirstOutputWei: candidate.firstOutputWei.toString(),
        heuristicSecondOutputWei: candidate.secondOutputWei.toString(),
        rejectionReason: candidate.rejectionReason,
        quoteAttempted: true,
        quoteSuccess: false,
        quoteError: error instanceof Error ? error.message : String(error),
      }, "pre_ladder_native_audit: native quote failed");
    }
  }
}
