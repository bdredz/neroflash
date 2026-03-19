import type { ChainConfig, PriceHealthSnapshot, PriceQuote, Route } from 'neroflash-shared';
import type { Logger } from 'pino';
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
  | 'guardrail_flash_size_exceeded';

interface RouteProcessorArgs {
  chain: ChainConfig;
  paper: boolean;
  route: Route;
  priceQuote: PriceQuote;
  priceHealth?: PriceHealthSnapshot;
  detectedAtMs: number;
  logger: Logger;
  runtimeHealth: RuntimeHealthTracker;
}

const MAX_ROUTE_LATENCY_MS = Number(process.env.MAX_ROUTE_LATENCY_MS ?? 5_000);

export async function processRouteCandidate(
  args: RouteProcessorArgs
): Promise<'rejected' | 'paper_accepted' | 'live_submitted'> {
  const {
    chain,
    paper,
    route,
    priceQuote,
    priceHealth,
    detectedAtMs,
    logger,
    runtimeHealth
  } = args;

  logRouteEvent(logger, 'route_detected', {
    chain: chain.name,
    route,
    priceQuote,
    detectionLatencyMs: Date.now() - detectedAtMs
  });
  runtimeHealth.recordRouteDetected();

  const rejectionReasons = getPriceRejections(priceQuote, priceHealth);
  if (Date.now() - detectedAtMs > MAX_ROUTE_LATENCY_MS) {
    rejectionReasons.push('route_latency_exceeded');
  }
  if (route.expectedProfit <= 0n) {
    rejectionReasons.push('simulation_incomplete');
  }
  if (route.type !== 'triangular' && !route.pairId) {
    rejectionReasons.push('unlinked_pair');
  }
  if (rejectionReasons.length > 0) {
    logRouteRejection(logger, chain.name, route, priceQuote, rejectionReasons, detectedAtMs);
    for (const r of rejectionReasons) runtimeHealth.recordRejection(r);
    return 'rejected';
  }

  let gasEstimate;
  try {
    gasEstimate = await estimateGas(chain, route.steps.length, priceQuote.price);
    runtimeHealth.recordRpc(gasEstimate.latencyMs, gasEstimate.source);
  } catch (error) {
    logRouteRejection(logger, chain.name, route, priceQuote, ['gas_estimate_unavailable'], detectedAtMs, error);
    runtimeHealth.recordRejection('gas_estimate_unavailable');
    return 'rejected';
  }

  if (gasEstimate.source === 'fallback') {
    logRouteRejection(logger, chain.name, route, priceQuote, ['gas_estimate_unavailable'], detectedAtMs);
    runtimeHealth.recordRejection('gas_estimate_unavailable');
    return 'rejected';
  }

  const profitability = checkProfitability(route, gasEstimate.gasPriceWei, priceQuote.price);
  if (!profitability.profitable) {
    logRouteRejection(logger, chain.name, route, priceQuote, ['below_min_profit'], detectedAtMs, undefined, {
      gasCostUsd: gasEstimate.gasCostUsd,
      flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
      netProfitUsd: profitability.netProfitUsd
    });
    runtimeHealth.recordRejection('below_min_profit');
    return 'rejected';
  }

  const buildStartedAt = Date.now();
  let txData;
  try {
    txData = buildArbTx(route, chain);
  } catch (error) {
    logRouteRejection(logger, chain.name, route, priceQuote, ['tx_build_failed'], detectedAtMs, error, {
      gasCostUsd: gasEstimate.gasCostUsd,
      flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
      netProfitUsd: profitability.netProfitUsd
    });
    runtimeHealth.recordRejection('tx_build_failed');
    return 'rejected';
  }

  const txBuildLatencyMs = Date.now() - buildStartedAt;
  const logContext = {
    chain: chain.name,
    route,
    priceQuote,
    gasCostUsd: gasEstimate.gasCostUsd,
    gasPriceWei: gasEstimate.gasPriceWei.toString(),
    flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
    netProfitUsd: profitability.netProfitUsd,
    detectionLatencyMs: Date.now() - detectedAtMs,
    txBuildLatencyMs,
    builtTx: {
      to: txData.to,
      dataBytes: txData.data.length / 2 - 1,
      ...txData.metadata,
      minProfit: txData.metadata.minProfit.toString(),
      deadline: txData.metadata.deadline.toString()
    }
  };

  if (paper) {
    const simStartedAt = Date.now();
    const simulation = await simulateTransaction(txData, chain);
    const simLatencyMs = Date.now() - simStartedAt;
    runtimeHealth.recordRpc(simulation.latencyMs, 'rpc');

    if (!simulation.success) {
      logRouteRejection(logger, chain.name, route, priceQuote, ['simulation_reverted'], detectedAtMs, simulation.revertReason, {
        gasCostUsd: gasEstimate.gasCostUsd,
        flashFeeUsd: toUsd(profitability.flashFee, priceQuote.price),
        netProfitUsd: profitability.netProfitUsd,
        simLatencyMs
      });
      runtimeHealth.recordRejection('simulation_reverted');
    }

    // Record paper trade with simulation result:
    // - success: actualPnl = expectedPnl (validated by on-chain simulation)
    // - revert: actualPnl = 0 (trade would have failed)
    const simActualPnl = simulation.success ? profitability.netProfitUsd : 0;

    logTradeSafely(runtimeHealth, () =>
      logTrade({
        chain: chain.name,
        route,
        expectedPnl: profitability.netProfitUsd,
        actualPnl: simActualPnl,
        gasCost: gasEstimate.gasCostUsd,
        flashFee: toUsd(profitability.flashFee, priceQuote.price),
        txHash: '',
        status: 'paper',
        detectionMs: logContext.detectionLatencyMs,
        executionMs: simLatencyMs,
        blockNumber: Number(simulation.blockNumber)
      })
    );
    logRouteEvent(logger, 'route_paper_accepted', {
      ...logContext,
      simulationSuccess: simulation.success,
      simLatencyMs,
      simBlockNumber: Number(simulation.blockNumber),
      ...(simulation.revertReason ? { simRevertReason: simulation.revertReason } : {})
    });
    runtimeHealth.recordRouteAccepted();
    return 'paper_accepted';
  }

  const executionStartedAt = Date.now();
  const result = await submitTransaction(txData, chain);
  logRouteEvent(logger, 'route_live_submitted', {
    ...logContext,
    txHash: result.txHash
  });
  logTradeSafely(runtimeHealth, () =>
    logTrade({
      chain: chain.name,
      route,
      expectedPnl: profitability.netProfitUsd,
      actualPnl: toUsd(result.actualProfit, priceQuote.price),
      gasCost: gasEstimate.gasCostUsd,
      flashFee: toUsd(profitability.flashFee, priceQuote.price),
      txHash: result.txHash,
      status: result.status,
      detectionMs: logContext.detectionLatencyMs,
      executionMs: Date.now() - executionStartedAt,
      blockNumber: result.blockNumber
    })
  );
  logRouteEvent(
    logger,
    result.status === 'success' ? 'route_live_confirmed' : 'route_live_reverted',
    {
      ...logContext,
      txHash: result.txHash,
      actualProfitUsd: toUsd(result.actualProfit, priceQuote.price),
      status: result.status
    }
  );
  runtimeHealth.recordRouteAccepted();
  return 'live_submitted';
}

function getPriceRejections(
  priceQuote: PriceQuote,
  priceHealth?: PriceHealthSnapshot
): RouteRejectionReason[] {
  // Chainlink L2 heartbeat is ~20-27 min; default must accommodate this
  if (priceQuote.freshnessMs > Number(process.env.PRICE_MAX_AGE_MS ?? 1_800_000)) {
    return ['stale_price'];
  }

  if (priceQuote.confidence === 'low' || priceHealth?.healthy === false) {
    return ['low_confidence_price'];
  }

  return [];
}

function logTradeSafely(
  runtimeHealth: RuntimeHealthTracker,
  writeTrade: () => void
): void {
  try {
    writeTrade();
    runtimeHealth.recordDbWrite();
  } catch (error) {
    runtimeHealth.recordDbWrite(error);
  }
}
