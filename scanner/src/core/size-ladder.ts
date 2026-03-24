import { parseEther, formatEther } from 'viem';
import type { ChainConfig, NativeQuote, PriceQuote, Route } from 'neroflash-shared';
import { V1_SIZE_LADDER_USD, DEXES } from 'neroflash-shared';
import { quoteRoute } from '../execution/native-quoter';
import { getEffectiveMaxFlashAmount } from '../execution/contract-limits';
import type { Logger } from 'pino';

const FLASH_FEE_BPS = 5n;
const BASIS_POINTS = 10_000n;

export interface SizeBandResult {
  sizeUsd: number;
  sizeWei: bigint;
  quotes: NativeQuote[];
  grossProfitWei: bigint;
  flashFeeWei: bigint;
  netProfitEstimateUsd: number;
}

/** Resolve DEX names from router addresses on a route for logging. */
function getRouteDexFamilies(route: Route, chainId: number): string[] {
  return route.steps.map(step => {
    const dex = DEXES.find(
      d => d.routerAddress.toLowerCase() === step.router.toLowerCase() && d.chainId === chainId
    );
    return dex ? `${dex.name}(${dex.type})` : `unknown(${step.router.slice(0, 10)})`;
  });
}

function getRouteFamily(route: Route): string {
  return `${route.type}:${route.source}`;
}

/**
 * Evaluates the V1 size ladder for a route candidate.
 * Returns the best size band (highest positive net) or null if none are positive.
 */
export async function evaluateSizeLadder(
  chain: ChainConfig,
  route: Route,
  priceQuote: PriceQuote,
  gasCostUsd: number,
  logger?: Logger,
): Promise<SizeBandResult | null> {
  const bands = V1_SIZE_LADDER_USD[chain.name];
  if (!bands || bands.length === 0) {
    logger?.info({ chain: chain.name, pairKey: route.pairKey }, 'size_ladder_skip: no bands configured for chain');
    return null;
  }

  const ethPrice = priceQuote.price;
  const routeFamily = getRouteFamily(route);
  const dexFamilies = getRouteDexFamilies(route, chain.chainId);
  const routerAddresses = route.steps.map(step => step.router);

  // Get contract-aware max — use max band + 10% buffer as the config ceiling
  const configMaxWei = parseEther((Math.max(...bands) / ethPrice * 1.1).toFixed(6));
  const { effectiveMaxWei } = await getEffectiveMaxFlashAmount(chain, configMaxWei);

  const results: SizeBandResult[] = [];
  let quotedCount = 0;
  let failedCount = 0;
  let cappedCount = 0;

  for (const sizeUsd of bands) {
    const sizeWei = parseEther((sizeUsd / ethPrice).toFixed(6));

    // Skip if above contract cap
    if (sizeWei > effectiveMaxWei) {
      cappedCount++;
      logger?.info({
        event: 'size_ladder_band',
        chain: chain.name,
        routeType: route.type,
        routeSource: route.source,
        routeFamily,
        pairKey: route.pairKey,
        routerAddresses,
        dexFamilies,
        bandUsd: sizeUsd,
        quoteAttempted: false,
        outcome: 'capped',
        reason: 'above_contract_max',
      }, 'size_ladder_band: skipped — above contract cap');
      continue;
    }

    try {
      const quotes = await quoteRoute(chain, {
        steps: route.steps,
        inputAmount: sizeWei,
      });

      const finalOutput = quotes[quotes.length - 1].amountOutQuoted;
      const grossProfitWei = finalOutput > sizeWei ? finalOutput - sizeWei : 0n;
      const flashFeeWei = (sizeWei * FLASH_FEE_BPS) / BASIS_POINTS;
      const grossProfitUsd = Number(formatEther(grossProfitWei)) * ethPrice;
      const flashFeeUsd = Number(formatEther(flashFeeWei)) * ethPrice;
      const netProfitEstimateUsd = grossProfitUsd - flashFeeUsd - gasCostUsd;

      quotedCount++;
      const quoteSource = quotes.map(q => q.quoteSource).join('>');

      logger?.info({
        event: 'size_ladder_band',
        chain: chain.name,
        routeType: route.type,
        routeSource: route.source,
        routeFamily,
        pairKey: route.pairKey,
        routerAddresses,
        dexFamilies,
        bandUsd: sizeUsd,
        quoteAttempted: true,
        outcome: netProfitEstimateUsd > 0 ? 'positive' : 'negative',
        quoteSuccess: true,
        quoteSource,
        quotedOutputWei: finalOutput.toString(),
        inputWei: sizeWei.toString(),
        grossProfitUsd: Math.round(grossProfitUsd * 10000) / 10000,
        flashFeeUsd: Math.round(flashFeeUsd * 10000) / 10000,
        gasCostUsd: Math.round(gasCostUsd * 10000) / 10000,
        netEstimateUsd: Math.round(netProfitEstimateUsd * 10000) / 10000,
        reason: netProfitEstimateUsd > 0 ? 'profitable' : 'net_negative',
      }, `size_ladder_band: ${netProfitEstimateUsd > 0 ? 'positive' : 'negative'} at $${sizeUsd}`);

      results.push({
        sizeUsd,
        sizeWei,
        quotes,
        grossProfitWei,
        flashFeeWei,
        netProfitEstimateUsd,
      });
    } catch (err) {
      failedCount++;
      const errMsg = err instanceof Error ? err.message : String(err);
      logger?.info({
        event: 'size_ladder_band',
        chain: chain.name,
        routeType: route.type,
        routeSource: route.source,
        routeFamily,
        pairKey: route.pairKey,
        routerAddresses,
        dexFamilies,
        bandUsd: sizeUsd,
        quoteAttempted: true,
        outcome: 'quote_failed',
        quoteSuccess: false,
        quoteError: errMsg.slice(0, 300),
        reason: 'quote_exception',
      }, `size_ladder_band: quote failed at $${sizeUsd}`);
      continue;
    }
  }

  // Pick the band with highest positive net
  const positive = results.filter(r => r.netProfitEstimateUsd > 0);

  logger?.info({
    event: 'size_ladder_result',
    chain: chain.name,
    routeType: route.type,
    routeSource: route.source,
    routeFamily,
    pairKey: route.pairKey,
    routerAddresses,
    dexFamilies,
    bandsTotal: bands.length,
    bandsQuoted: quotedCount,
    bandsFailed: failedCount,
    bandsCapped: cappedCount,
    bandsPositive: positive.length,
    bestBandUsd: positive.length > 0 ? positive.sort((a, b) => b.netProfitEstimateUsd - a.netProfitEstimateUsd)[0].sizeUsd : null,
    bestNetUsd: positive.length > 0 ? Math.round(positive[0].netProfitEstimateUsd * 10000) / 10000 : null,
    upgraded: positive.length > 0,
  }, positive.length > 0
    ? `size_ladder_result: UPGRADED to native at $${positive[0].sizeUsd}`
    : `size_ladder_result: no positive band (${quotedCount} quoted, ${failedCount} failed, ${cappedCount} capped)`);

  if (positive.length === 0) return null;

  positive.sort((a, b) => b.netProfitEstimateUsd - a.netProfitEstimateUsd);
  return positive[0];
}
