import type { Logger } from 'pino';
import type { PriceQuote, Route } from 'neroflash-shared';
import { formatEther } from 'viem';
import type { RouteRejectionReason } from './route-processor';

export function logRouteEvent(
  logger: Logger,
  event: string,
  details: {
    chain: string;
    route: Route;
    priceQuote: PriceQuote;
    detectionLatencyMs: number;
    [key: string]: unknown;
  }
): void {
  const {
    chain,
    route,
    priceQuote,
    detectionLatencyMs,
    ...extra
  } = details;
  logger.info(
    {
      event,
      chain,
      routeType: route.type,
      routeSource: route.source,
      pairId: route.pairId ?? 0,
      pairKey: route.pairKey,
      poolAddresses: route.poolAddresses,
      tokenPath: route.tokenPath,
      flashAmountWei: route.inputAmount.toString(),
      expectedGrossProfitWei: route.expectedProfit.toString(),
      expectedGrossProfitUsd: toUsd(route.expectedProfit, priceQuote.price),
      priceSource: priceQuote.source,
      priceConfidence: priceQuote.confidence,
      priceFreshnessMs: priceQuote.freshnessMs,
      detectionLatencyMs,
      ...extra
    },
    event
  );
}

export function logRouteRejection(
  logger: Logger,
  chain: string,
  route: Route,
  priceQuote: PriceQuote,
  reasons: RouteRejectionReason[],
  detectedAtMs: number,
  error?: unknown,
  extra: Record<string, unknown> = {}
): void {
  logRouteEvent(logger, 'route_rejected', {
    chain,
    route,
    priceQuote,
    rejectionReasons: reasons,
    detectionLatencyMs: Date.now() - detectedAtMs,
    error: error instanceof Error ? error.message : undefined,
    ...extra
  });
}

export function toUsd(amountWei: bigint, ethPriceUsd: number): number {
  return Number(formatEther(amountWei)) * ethPriceUsd;
}
