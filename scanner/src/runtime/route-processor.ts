import type { BrainDecision, ChainConfig, PriceHealthSnapshot, PriceQuote, Route } from 'neroflash-shared';
import { getSystemState, isV1ApprovedRoute, V1_QUOTE_TARGET_AGE_MS, V1_QUOTE_HARD_REJECT_MS, V1_BLOCK_DRIFT_MAX } from 'neroflash-shared';
import type { Logger } from 'pino';
import { ProbabilityBrain } from '../brain/probability-brain';
import { checkProfitability } from '../core/profitability';
import { logTrade } from '../data/trade-logger';
import { estimateGas } from '../execution/gas-estimator';
import { buildArbTx } from '../execution/tx-builder';
import { getCurrentBlock } from '../execution/native-quoter';
import { evaluateSizeLadder } from '../core/size-ladder';
import { getContractMaxTradeAmount } from '../execution/contract-limits';
import { submitTransaction } from '../execution/tx-submitter';
import { simulateTransaction } from '../execution/tx-simulator';
import { decodeRevertReason } from '../execution/error-decoder';
import type { RuntimeHealthTracker } from '../monitoring/runtime-health';
import { logRouteEvent, logRouteRejection, toUsd } from './route-logging';

export type RouteRejectionReason =
  | 'stale_price'
  | 'low_confidence_price'
  | 'unpriced_token'
  | 'below_min_profit'
  | 'gas_estimate_unavailable'
  | 'simulation_incomplete'
  | 'unsupported_route_type'
  | 'route_latency_exceeded'
  | 'malformed_pool_state'
  | 'tx_build_failed'
  | 'simulation_reverted'
  | 'unlinked_pair'
  | 'system_paused'
  | 'guardrail_flash_size_exceeded'
  | 'brain_rejected'
  | 'brain_deprioritized'
  | 'brain_live_blocked'
  | 'brain_quarantine'
  | 'dead_man_blocked'
  | 'non_v1_approved'
  | 'stale_quote'
  | 'submit_gate_failed'
  | 'v1_quarantined';


interface RouteProcessorArgs {
  brain: ProbabilityBrain;
  chain: ChainConfig;
  paper: boolean;
  route: Route;
  priceQuote: PriceQuote;
  priceHealth?: PriceHealthSnapshot;
  detectedAtMs: number;
  logger: Logger;
  runtimeHealth: RuntimeHealthTracker;
}

interface RouteLogContext {
  chain: string;
  route: Route;
  priceQuote: PriceQuote;
  gasCostUsd: number;
  gasPriceWei: string;
  flashFeeUsd: number;
  netProfitUsd: number;
  detectionLatencyMs: number;
  builtTx: Record<string, unknown>;
  brainScore: number;
  brainConfidence: number;
  brainDecision: BrainDecision;
  brainAppliedAction: BrainDecision;
  brainRegime: string;
  fingerprint: string;
}

const MAX_ROUTE_LATENCY_MS = Number(process.env.MAX_ROUTE_LATENCY_MS ?? 5_000);

export async function processRouteCandidate(
  args: RouteProcessorArgs
): Promise<'rejected' | 'paper_accepted' | 'live_submitted'> {
  const { brain, chain, paper, route, priceQuote, priceHealth, detectedAtMs, logger, runtimeHealth } = args;
  logRouteEvent(logger, 'route_detected', {
    chain: chain.name,
    route,
    priceQuote,
    detectionLatencyMs: Date.now() - detectedAtMs
  });
  runtimeHealth.recordRouteDetected();

  const guardrailRejections = getGuardrailRejections(chain, route, priceQuote, priceHealth, detectedAtMs);
  if (guardrailRejections.length > 0) {
    brain.recordGuardrailDecision({
      route,
      priceQuote,
      reasons: guardrailRejections,
      expectedProfitUsd: toUsd(route.expectedProfit, priceQuote.price)
    });
    logRouteRejection(logger, chain.name, route, priceQuote, guardrailRejections, detectedAtMs);
    for (const reason of guardrailRejections) {
      runtimeHealth.recordRejection(reason);
    }
    return 'rejected';
  }

  const gasEstimate = await getGasEstimate(chain, route, priceQuote, detectedAtMs, logger, runtimeHealth, brain);
  if (!gasEstimate) {
    return 'rejected';
  }

  const profitability = checkProfitability(route, gasEstimate.gasPriceWei, priceQuote.price);
  if (!profitability.profitable) {
    brain.recordGuardrailDecision({
      route,
      priceQuote,
      reasons: ['below_min_profit'],
      expectedProfitUsd: profitability.netProfitUsd,
      gasCostUsd: gasEstimate.gasCostUsd
    });
    logRouteRejection(logger, chain.name, route, priceQuote, ['below_min_profit'], detectedAtMs, undefined, {
      gasCostUsd: gasEstimate.gasCostUsd,
      flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
      netProfitUsd: profitability.netProfitUsd
    });
    runtimeHealth.recordRejection('below_min_profit');
    return 'rejected';
  }

  const evaluation = brain.evaluate({
    paper,
    route,
    priceQuote,
    priceHealth,
    gasEstimate,
    profitability,
    detectedAtMs,
    runtimeSnapshot: runtimeHealth.getSnapshot()
  });
  const decisionId = brain.recordDecision({
    route,
    evaluation,
    expectedProfitUsd: profitability.netProfitUsd,
    gasCostUsd: gasEstimate.gasCostUsd
  });

  if (shouldRejectFromBrain(evaluation.appliedAction, paper)) {
    const rejectionReason = getBrainRejectionReason(evaluation.appliedAction, paper);
    brain.recordOutcome(decisionId, rejectionReason, 0);
    logRouteRejection(logger, chain.name, route, priceQuote, [rejectionReason], detectedAtMs, undefined, {
      gasCostUsd: gasEstimate.gasCostUsd,
      flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
      netProfitUsd: profitability.netProfitUsd,
      brainScore: evaluation.score,
      brainConfidence: evaluation.confidence,
      brainDecision: evaluation.appliedAction,
      brainRegime: evaluation.regime,
      fingerprint: evaluation.fingerprint
    });
    runtimeHealth.recordRejection(rejectionReason);
    return 'rejected';
  }

  // Zero-trust Node 3.2: laddered sizing with native quotes
  const quoteStartMs = Date.now();
  try {
    const bestBand = await evaluateSizeLadder(chain, route, priceQuote, gasEstimate.gasCostUsd, logger);
    if (bestBand) {
      route.inputAmount = bestBand.sizeWei;
      route.quoteProvenance = 'native';
      route.nativeQuotes = bestBand.quotes;
      route.selectedSizeBandUsd = bestBand.sizeUsd;
      // Update step amountOutMin from native quotes
      for (let i = 0; i < route.steps.length; i++) {
        if (bestBand.quotes[i]) {
          route.steps[i].amountOutMin = bestBand.quotes[i].amountOutQuoted;
        }
      }
      // Update route output/profit from native quotes
      const finalOutput = bestBand.quotes[bestBand.quotes.length - 1].amountOutQuoted;
      route.expectedOutput = finalOutput;
      route.expectedProfit = finalOutput > route.inputAmount ? finalOutput - route.inputAmount : 0n;
    } else {
      logger.debug({ pairKey: route.pairKey }, 'No positive size band found — route remains heuristic');
    }
  } catch (quoteErr) {
    const quoteErrMsg = quoteErr instanceof Error ? quoteErr.message : String(quoteErr);
    logger.warn({ err: quoteErrMsg, pairKey: route.pairKey }, 'Size ladder evaluation failed — route remains heuristic');
  }

  // Zero-trust Node 2.3: quote age gate — reject stale quotes
  if (route.quoteProvenance === 'native' && route.nativeQuotes && route.nativeQuotes.length > 0) {
    const quoteAgeMs = Date.now() - quoteStartMs;

    if (quoteAgeMs > V1_QUOTE_HARD_REJECT_MS) {
      brain.recordOutcome(decisionId, 'stale_quote', 0);
      logRouteRejection(logger, chain.name, route, priceQuote, ['stale_quote'], detectedAtMs, undefined, {
        quoteAgeMs,
        threshold: V1_QUOTE_HARD_REJECT_MS,
      });
      runtimeHealth.recordRejection('stale_quote');
      return 'rejected';
    }

    if (quoteAgeMs > V1_QUOTE_TARGET_AGE_MS) {
      logger.warn({ quoteAgeMs, pairKey: route.pairKey, threshold: V1_QUOTE_TARGET_AGE_MS }, 'Quote age exceeds target — proceeding but degraded');
    }
  }

  // Zero-trust Node 2.3: same-state block drift check — reject if head advanced past quote
  if (route.quoteProvenance === 'native' && route.nativeQuotes && route.nativeQuotes.length > 0) {
    try {
      const currentBlock = await getCurrentBlock(chain);
      const quoteBlock = route.nativeQuotes[0].quoteBlock;
      const blockDrift = currentBlock - quoteBlock;
      if (blockDrift > BigInt(V1_BLOCK_DRIFT_MAX)) {
        brain.recordOutcome(decisionId, 'stale_quote', 0);
        logRouteRejection(logger, chain.name, route, priceQuote, ['stale_quote'], detectedAtMs, undefined, {
          quoteBlock: quoteBlock.toString(),
          currentBlock: currentBlock.toString(),
          blockDrift: blockDrift.toString(),
        });
        runtimeHealth.recordRejection('stale_quote');
        return 'rejected';
      }
    } catch {
      // Non-fatal: block head check failed — proceed without invalidation
    }
  }

  let txData;
  try {
    txData = buildArbTx(route, chain, paper);
  } catch (error) {
    brain.recordOutcome(decisionId, 'build_failed', 0);
    logRouteRejection(logger, chain.name, route, priceQuote, ['tx_build_failed'], detectedAtMs, error, {
      gasCostUsd: gasEstimate.gasCostUsd,
      flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
      netProfitUsd: profitability.netProfitUsd,
      brainScore: evaluation.score,
      brainConfidence: evaluation.confidence,
      brainDecision: evaluation.recommendedAction
    });
    runtimeHealth.recordRejection('tx_build_failed');
    return 'rejected';
  }

  const logContext: RouteLogContext = {
    chain: chain.name,
    route,
    priceQuote,
    gasCostUsd: gasEstimate.gasCostUsd,
    gasPriceWei: gasEstimate.gasPriceWei.toString(),
    flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
    netProfitUsd: profitability.netProfitUsd,
    detectionLatencyMs: Date.now() - detectedAtMs,
    builtTx: {
      to: txData.to,
      dataBytes: txData.data.length / 2 - 1,
      ...txData.metadata,
      minProfit: txData.metadata.minProfit.toString(),
      deadline: txData.metadata.deadline.toString()
    },
    brainScore: evaluation.score,
    brainConfidence: evaluation.confidence,
    brainDecision: evaluation.recommendedAction,
    brainAppliedAction: evaluation.appliedAction,
    brainRegime: evaluation.regime,
    fingerprint: evaluation.fingerprint
  };

  // Dead man's switch: refuse live trades if ops agent heartbeat is stale
  if (!paper) {
    const heartbeatStr = getSystemState('ops_agent_heartbeat');
    const heartbeatAge = heartbeatStr
      ? Math.floor(Date.now() / 1000) - parseInt(heartbeatStr, 10)
      : Infinity;
    const DEAD_MAN_THRESHOLD = 300; // 5 minutes

    if (heartbeatAge > DEAD_MAN_THRESHOLD) {
      runtimeHealth.recordRejection('dead_man_blocked');
      logRouteRejection(logger, chain.name, route, priceQuote, ['dead_man_blocked'], detectedAtMs, undefined, {
        gasCostUsd: gasEstimate.gasCostUsd,
      });
      brain.recordOutcome(decisionId, 'dead_man_blocked', 0);
      return 'rejected';
    }
  }

  if (paper) {
    return handlePaperRoute({
      chain,
      route,
      txData,
      priceQuote,
      profitabilityNetPnl: profitability.netProfitUsd,
      flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
      gasCostUsd: gasEstimate.gasCostUsd,
      detectedAtMs,
      quoteStartMs,
      logger,
      runtimeHealth,
      logContext,
      brain,
      decisionId,
      evaluation
    });
  }

  return handleLiveRoute({
    chain,
    route,
    txData,
    priceQuote,
    profitabilityNetPnl: profitability.netProfitUsd,
    flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
    gasCostUsd: gasEstimate.gasCostUsd,
    quoteStartMs,
    logger,
    runtimeHealth,
    logContext,
    brain,
    decisionId,
    evaluation
  });
}

async function getGasEstimate(
  chain: ChainConfig,
  route: Route,
  priceQuote: PriceQuote,
  detectedAtMs: number,
  logger: Logger,
  runtimeHealth: RuntimeHealthTracker,
  brain: ProbabilityBrain
) {
  try {
    const gasEstimate = await estimateGas(chain, route.steps.length, priceQuote.price);
    runtimeHealth.recordRpc(gasEstimate.latencyMs, gasEstimate.source);
    if (gasEstimate.source !== 'rpc') {
      brain.recordGuardrailDecision({
        route,
        priceQuote,
        reasons: ['gas_estimate_unavailable'],
        expectedProfitUsd: toUsd(route.expectedProfit, priceQuote.price),
        gasCostUsd: gasEstimate.gasCostUsd
      });
      logRouteRejection(logger, chain.name, route, priceQuote, ['gas_estimate_unavailable'], detectedAtMs);
      runtimeHealth.recordRejection('gas_estimate_unavailable');
      return undefined;
    }
    return gasEstimate;
  } catch (error) {
    brain.recordGuardrailDecision({
      route,
      priceQuote,
      reasons: ['gas_estimate_unavailable'],
      expectedProfitUsd: toUsd(route.expectedProfit, priceQuote.price)
    });
    logRouteRejection(logger, chain.name, route, priceQuote, ['gas_estimate_unavailable'], detectedAtMs, error);
    runtimeHealth.recordRejection('gas_estimate_unavailable');
    return undefined;
  }
}

async function handlePaperRoute(input: {
  chain: ChainConfig;
  route: Route;
  txData: ReturnType<typeof buildArbTx>;
  priceQuote: PriceQuote;
  profitabilityNetPnl: number;
  flashFeeUsd: number;
  gasCostUsd: number;
  detectedAtMs: number;
  quoteStartMs: number;
  logger: Logger;
  runtimeHealth: RuntimeHealthTracker;
  logContext: RouteLogContext;
  brain: ProbabilityBrain;
  decisionId: number;
  evaluation: ReturnType<ProbabilityBrain['evaluate']>;
}): Promise<'paper_accepted'> {
  const simStartedAt = Date.now();
  const simulation = await simulateTransaction(input.txData, input.chain);
  const simLatencyMs = Date.now() - simStartedAt;
  input.runtimeHealth.recordRpc(simulation.latencyMs, 'rpc');

  if (!simulation.success) {
    input.brain.recordOutcome(input.decisionId, 'paper_reverted', 0);
    logRouteRejection(input.logger, input.chain.name, input.route, input.priceQuote, ['simulation_reverted'], input.detectedAtMs, simulation.revertReason, {
      gasCostUsd: input.gasCostUsd,
      flashFeeUsd: input.flashFeeUsd,
      netProfitUsd: input.profitabilityNetPnl,
      simLatencyMs,
      brainScore: input.evaluation.score,
      brainDecision: input.evaluation.appliedAction
    });
    input.runtimeHealth.recordRejection('simulation_reverted');
  }

  // Zero-trust: paper mode never writes synthetic profit into actualPnl.
  // paper_reverted = simulation reverted
  // paper = simulation passed (use simulatedExecutablePnl for paper signal)
  const tradeStatus = simulation.success ? 'paper' as const : 'paper_reverted' as const;
  const actualPnl = 0; // Zero-trust: paper actualPnl is always 0; simulatedExecutablePnl carries the paper signal
  logTradeSafely(input.runtimeHealth, () => logTrade({
    chain: input.chain.name,
    route: input.route,
    routeSource: input.route.source,
    routeDecisionId: input.decisionId,
    fingerprint: input.evaluation.fingerprint,
    brainScore: input.evaluation.score,
    brainConfidence: input.evaluation.confidence,
    brainDecision: input.evaluation.appliedAction,
    brainRegime: input.evaluation.regime,
    brainPolicyVersion: process.env.PROBABILITY_BRAIN_POLICY_VERSION ?? 'brain-v1',
    expectedPnl: input.profitabilityNetPnl,
    actualPnl,
    gasCost: input.gasCostUsd,
    flashFee: input.flashFeeUsd,
    txHash: '',
    status: tradeStatus,
    detectionMs: Number(input.logContext.detectionLatencyMs),
    executionMs: simLatencyMs,
    blockNumber: Number(simulation.blockNumber),
    selectedSizeBandUsd: input.route.selectedSizeBandUsd,
    quoteProvenance: input.route.quoteProvenance,
    quoteAgeMs: Date.now() - input.quoteStartMs,
    quoteBlock: input.route.nativeQuotes?.[0] ? Number(input.route.nativeQuotes[0].quoteBlock) : undefined,
    heuristicExpectedPnl: input.profitabilityNetPnl,
    quotedExpectedPnl: input.route.quoteProvenance === 'native' ? input.profitabilityNetPnl : undefined,
    simulatedExecutablePnl: simulation.success ? input.profitabilityNetPnl : undefined,
    gasCostEstimated: input.gasCostUsd,
    flashFeeEstimated: input.flashFeeUsd,
    ...(tradeStatus === 'paper_reverted' ? (() => {
      const decoded = decodeRevertReason(simulation.rawError ?? simulation.revertReason);
      return {
        revertReasonCode: decoded.code,
        revertReasonSelector: decoded.selector,
        revertReasonText: decoded.text,
        failedStepIndex: decoded.stepIndex,
        failedAtStage: 'simulation' as const,
      };
    })() : {}),
  }));
  if (simulation.success) {
    input.brain.recordOutcome(input.decisionId, 'paper_success', actualPnl);
  }
  logRouteEvent(input.logger, 'route_paper_accepted', {
    ...input.logContext,
    simulationSuccess: simulation.success,
    simLatencyMs,
    simBlockNumber: Number(simulation.blockNumber),
    ...(simulation.revertReason ? { simRevertReason: simulation.revertReason } : {})
  });
  input.runtimeHealth.recordRouteAccepted();
  return 'paper_accepted';
}

async function handleLiveRoute(input: {
  chain: ChainConfig;
  route: Route;
  txData: ReturnType<typeof buildArbTx>;
  priceQuote: PriceQuote;
  profitabilityNetPnl: number;
  flashFeeUsd: number;
  gasCostUsd: number;
  quoteStartMs: number;
  logger: Logger;
  runtimeHealth: RuntimeHealthTracker;
  logContext: RouteLogContext;
  brain: ProbabilityBrain;
  decisionId: number;
  evaluation: ReturnType<ProbabilityBrain['evaluate']>;
}): Promise<'live_submitted' | 'rejected'> {
  // ====================================================================
  // Zero-trust Node 5.2: Final submit gate
  // Every condition must pass. Any failure = reject with audit trail.
  // ====================================================================
  const gateFailures: string[] = [];

  // 1. Route allowlisted
  if (!isV1ApprovedRoute(input.route, input.chain.name)) {
    gateFailures.push('route_not_v1_approved');
  }

  // 2. Native quote available
  if (input.route.quoteProvenance !== 'native' || !input.route.nativeQuotes?.length) {
    gateFailures.push('no_native_quote');
  }

  // 3. Quote fresh (< V1_QUOTE_HARD_REJECT_MS)
  const quoteAge = Date.now() - input.quoteStartMs;
  if (quoteAge > V1_QUOTE_HARD_REJECT_MS) {
    gateFailures.push(`quote_stale_${quoteAge}ms`);
  }

  // 4. State unchanged (block drift ≤ V1_BLOCK_DRIFT_MAX)
  if (input.route.nativeQuotes?.length) {
    try {
      const currentBlock = await getCurrentBlock(input.chain);
      const drift = currentBlock - input.route.nativeQuotes[0].quoteBlock;
      if (drift > BigInt(V1_BLOCK_DRIFT_MAX)) {
        gateFailures.push(`block_drift_${drift}`);
      }
    } catch {
      gateFailures.push('block_check_failed');
    }
  }

  // 5. Size under contract cap
  const contractMax = await getContractMaxTradeAmount(input.chain);
  if (contractMax && input.route.inputAmount > contractMax) {
    gateFailures.push('size_exceeds_contract_cap');
  }

  // 6. Exact sim passed (tx was already built — if we got here, buildArbTx succeeded)
  // Sim is done separately for live after gate passes

  // 7. Quoted expected net > configured floor
  const V1_NET_FLOOR_USD = Number(process.env.V1_NET_FLOOR_USD ?? 5);
  if (input.profitabilityNetPnl < V1_NET_FLOOR_USD) {
    gateFailures.push(`net_below_floor_${input.profitabilityNetPnl.toFixed(2)}_vs_${V1_NET_FLOOR_USD}`);
  }

  if (gateFailures.length > 0) {
    input.logger.warn({
      pairKey: input.route.pairKey,
      chain: input.chain.name,
      gateFailures,
    }, 'Submit gate REJECTED — trade not submitted');
    input.brain.recordOutcome(input.decisionId, 'submit_gate_failed', 0);
    input.runtimeHealth.recordRejection('submit_gate_failed');
    return 'rejected';
  }

  input.logger.info({
    pairKey: input.route.pairKey,
    chain: input.chain.name,
    quoteAge,
    netProfitUsd: input.profitabilityNetPnl,
    sizeBandUsd: input.route.selectedSizeBandUsd,
  }, 'Submit gate PASSED — proceeding to execution');

  const executionStartedAt = Date.now();
  const result = await submitTransaction(input.txData, input.chain);
  logRouteEvent(input.logger, 'route_live_submitted', { ...input.logContext, txHash: result.txHash });
  const actualPnl = toUsd(result.actualProfit, input.priceQuote.price);

  // Node 6.2: Realized reconciliation — compute actual gas and flash fee from receipt
  const gasCostRealizedWei = result.gasUsed * result.effectiveGasPrice;
  const gasCostRealizedUsd = toUsd(gasCostRealizedWei, input.priceQuote.price);
  const FLASH_FEE_BPS = 5n;
  const flashFeeRealizedWei = (input.route.inputAmount * FLASH_FEE_BPS) / 10_000n;
  const flashFeeRealizedUsd = toUsd(flashFeeRealizedWei, input.priceQuote.price);
  // Realized net = actual profit from event - realized gas - realized flash fee
  const realizedNetUsd = actualPnl - gasCostRealizedUsd - flashFeeRealizedUsd;

  logTradeSafely(input.runtimeHealth, () => logTrade({
    chain: input.chain.name,
    route: input.route,
    routeSource: input.route.source,
    routeDecisionId: input.decisionId,
    fingerprint: input.evaluation.fingerprint,
    brainScore: input.evaluation.score,
    brainConfidence: input.evaluation.confidence,
    brainDecision: input.evaluation.appliedAction,
    brainRegime: input.evaluation.regime,
    brainPolicyVersion: process.env.PROBABILITY_BRAIN_POLICY_VERSION ?? 'brain-v1',
    expectedPnl: input.profitabilityNetPnl,
    actualPnl,
    gasCost: input.gasCostUsd,
    flashFee: input.flashFeeUsd,
    txHash: result.txHash,
    status: result.status,
    detectionMs: Number(input.logContext.detectionLatencyMs),
    executionMs: Date.now() - executionStartedAt,
    blockNumber: result.blockNumber,
    selectedSizeBandUsd: input.route.selectedSizeBandUsd,
    quoteProvenance: input.route.quoteProvenance,
    quoteAgeMs: Date.now() - input.quoteStartMs,
    quoteBlock: input.route.nativeQuotes?.[0] ? Number(input.route.nativeQuotes[0].quoteBlock) : undefined,
    heuristicExpectedPnl: input.profitabilityNetPnl,
    quotedExpectedPnl: input.route.quoteProvenance === 'native' ? input.profitabilityNetPnl : undefined,
    gasCostEstimated: input.gasCostUsd,
    gasCostRealized: gasCostRealizedUsd,
    flashFeeEstimated: input.flashFeeUsd,
    flashFeeRealized: flashFeeRealizedUsd,
    realizedPnl: realizedNetUsd,
  }));
  input.brain.recordOutcome(input.decisionId, result.status, actualPnl);
  logRouteEvent(
    input.logger,
    result.status === 'success' ? 'route_live_confirmed' : 'route_live_reverted',
    { ...input.logContext, txHash: result.txHash, actualProfitUsd: actualPnl, status: result.status }
  );
  input.runtimeHealth.recordRouteAccepted();
  return 'live_submitted';
}

function getGuardrailRejections(
  chain: ChainConfig,
  route: Route,
  priceQuote: PriceQuote,
  priceHealth: PriceHealthSnapshot | undefined,
  detectedAtMs: number
): RouteRejectionReason[] {
  const reasons: RouteRejectionReason[] = [];

  // V1 scope lock: defense-in-depth — reject anything route-finder should have already filtered
  if (!isV1ApprovedRoute(route, chain.name)) {
    reasons.push('non_v1_approved');
    return reasons; // early return — no point evaluating further
  }

  const chainMaxAge = chain.priceMaxAgeMs ?? Number(process.env.PRICE_MAX_AGE_MS ?? 1_800_000);
  if (priceQuote.freshnessMs > chainMaxAge) {
    reasons.push('stale_price');
  }
  if (priceQuote.confidence === 'low' || priceHealth?.healthy === false) {
    reasons.push('low_confidence_price');
  }
  if (Date.now() - detectedAtMs > MAX_ROUTE_LATENCY_MS) {
    reasons.push('route_latency_exceeded');
  }
  if (route.expectedProfit <= 0n) {
    reasons.push('simulation_incomplete');
  }
  if (route.type !== 'triangular' && !route.pairId) {
    reasons.push('unlinked_pair');
  }
  return reasons;
}

function shouldRejectFromBrain(action: string, paper: boolean): boolean {
  return paper
    ? action !== 'accept_paper' && action !== 'explore_in_paper_only'
    : action !== 'accept_live';
}

function getBrainRejectionReason(action: string, paper: boolean): RouteRejectionReason {
  if (!paper && action !== 'accept_live') {
    return 'brain_live_blocked';
  }
  if (action === 'quarantine_fingerprint' || action === 'quarantine_route_family') {
    return 'brain_quarantine';
  }
  if (action === 'deprioritize') {
    return 'brain_deprioritized';
  }
  return 'brain_rejected';
}

function logTradeSafely(runtimeHealth: RuntimeHealthTracker, writeTrade: () => void): void {
  try {
    writeTrade();
    runtimeHealth.recordDbWrite();
  } catch (error) {
    runtimeHealth.recordDbWrite(error);
  }
}
