import type { BrainDecision, ChainConfig, PriceHealthSnapshot, PriceQuote, Route } from 'neroflash-shared';
import { getSystemState } from 'neroflash-shared';
import type { Logger } from 'pino';
import { ProbabilityBrain } from '../brain/probability-brain';
import { checkProfitability } from '../core/profitability';
import { logTrade } from '../data/trade-logger';
import { estimateGas } from '../execution/gas-estimator';
import { buildArbTx } from '../execution/tx-builder';
import { submitTransaction } from '../execution/tx-submitter';
import { simulateTransaction } from '../execution/tx-simulator';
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
  | 'dead_man_blocked';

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

  let txData;
  try {
    txData = buildArbTx(route, chain);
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

  // Zero-trust: sim-pass and sim-fail are distinct statuses.
  // paper_reverted = simulation reverted (actual_pnl unknown, recorded as 0)
  // paper = simulation passed (actual_pnl = profitability estimate)
  const tradeStatus = simulation.success ? 'paper' as const : 'paper_reverted' as const;
  const actualPnl = simulation.success ? input.profitabilityNetPnl : 0;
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
    blockNumber: Number(simulation.blockNumber)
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
  logger: Logger;
  runtimeHealth: RuntimeHealthTracker;
  logContext: RouteLogContext;
  brain: ProbabilityBrain;
  decisionId: number;
  evaluation: ReturnType<ProbabilityBrain['evaluate']>;
}): Promise<'live_submitted'> {
  const executionStartedAt = Date.now();
  const result = await submitTransaction(input.txData, input.chain);
  logRouteEvent(input.logger, 'route_live_submitted', { ...input.logContext, txHash: result.txHash });
  const actualPnl = toUsd(result.actualProfit, input.priceQuote.price);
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
    blockNumber: result.blockNumber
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
