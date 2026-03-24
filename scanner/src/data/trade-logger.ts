import type { Route, Trade } from "neroflash-shared";
import { insertTrade } from "neroflash-shared";

export interface TradeLogInput {
  chain: string;
  route: Route;
  routeSource?: Route["source"];
  fingerprint?: string;
  brainScore?: number;
  brainConfidence?: number;
  brainDecision?: Trade["brainDecision"];
  brainRegime?: Trade["brainRegime"];
  routeDecisionId?: number;
  brainPolicyVersion?: string;
  expectedPnl: number;
  actualPnl: number;
  gasCost: number;
  flashFee: number;
  txHash: string;
  status: Trade["status"];
  detectionMs: number;
  executionMs: number;
  blockNumber: number;
  revertReasonCode?: string;
  revertReasonSelector?: string;
  revertReasonText?: string;
  failedStepIndex?: number;
  failedAtStage?: string;
  selectedSizeBandUsd?: number;
  quoteProvenance?: string;
  quoteAgeMs?: number;
  quoteBlock?: number;
  heuristicExpectedPnl?: number;
  quotedExpectedPnl?: number;
  simulatedExecutablePnl?: number;
  realizedPnl?: number;
  gasCostEstimated?: number;
  gasCostRealized?: number;
  flashFeeEstimated?: number;
  flashFeeRealized?: number;
}

/**
 * Logs a trade to the database. Throws if the route has no linked pair ID.
 *
 * A pairId of 0 means the route was not matched to any pair in the pairs table.
 * This is a data integrity violation — every trade must be traceable to a pair
 * for KPI calculations, lifecycle decisions, and calibration to work.
 *
 * Triangular routes are the only exception (no pair table entry by design).
 */
export function logTrade(input: TradeLogInput): number {
  const pairId = input.route.pairId ?? 0;

  if (pairId === 0 && input.route.type !== "triangular") {
    throw new Error(
      `Trade rejected: no pair linkage for ${input.route.type} route ` +
      `(pools: ${input.route.poolAddresses.join(", ")}). ` +
      `This means the route's pool addresses don't match any pair in the DB. ` +
      `Data quality guardrail: unlinked trades are never recorded.`
    );
  }

  // Zero-trust validation: reject data that would corrupt analysis
  if (input.expectedPnl === 0 && input.status !== 'paper_reverted') {
    throw new Error(
      `Trade rejected: expectedPnl=0 for status=${input.status}. ` +
      `Zero expected profit means broken profitability calc. Data integrity guardrail.`
    );
  }

  if (input.route.inputAmount === 0n) {
    throw new Error(
      `Trade rejected: inputAmount=0. Zero flash amount is invalid. Data integrity guardrail.`
    );
  }

  // Sanity bounds: catch wildly wrong values that indicate calculation bugs
  if (Math.abs(input.expectedPnl) > 10_000) {
    throw new Error(
      `Trade rejected: expectedPnl=${input.expectedPnl} exceeds sanity bound ($10k). Likely calculation bug.`
    );
  }

  if (input.gasCost < 0 || input.gasCost > 1_000) {
    throw new Error(
      `Trade rejected: gasCost=${input.gasCost} outside sanity bounds (0-$1000). Likely calculation bug.`
    );
  }

  return insertTrade({
    chain: input.chain,
    timestamp: Math.floor(Date.now() / 1000),
    pairId,
    routeType: input.route.type,
    routeSource: input.routeSource,
    fingerprint: input.fingerprint,
    brainScore: input.brainScore,
    brainConfidence: input.brainConfidence,
    brainDecision: input.brainDecision,
    brainRegime: input.brainRegime,
    routeDecisionId: input.routeDecisionId,
    brainPolicyVersion: input.brainPolicyVersion,
    flashAmount: input.route.inputAmount.toString(),
    expectedPnl: input.expectedPnl,
    actualPnl: input.actualPnl,
    gasCost: input.gasCost,
    flashFee: input.flashFee,
    txHash: input.txHash,
    status: input.status,
    detectionMs: input.detectionMs,
    executionMs: input.executionMs,
    blockNumber: input.blockNumber,
    revertReasonCode: input.revertReasonCode,
    revertReasonSelector: input.revertReasonSelector,
    revertReasonText: input.revertReasonText,
    failedStepIndex: input.failedStepIndex,
    failedAtStage: input.failedAtStage,
    selectedSizeBandUsd: input.selectedSizeBandUsd,
    quoteProvenance: input.quoteProvenance,
    quoteAgeMs: input.quoteAgeMs,
    quoteBlock: input.quoteBlock,
    heuristicExpectedPnl: input.heuristicExpectedPnl,
    quotedExpectedPnl: input.quotedExpectedPnl,
    simulatedExecutablePnl: input.simulatedExecutablePnl,
    realizedPnl: input.realizedPnl,
    gasCostEstimated: input.gasCostEstimated,
    gasCostRealized: input.gasCostRealized,
    flashFeeEstimated: input.flashFeeEstimated,
    flashFeeRealized: input.flashFeeRealized,
  });
}
