import type { BrainFeatureSnapshot, FingerprintStats, Route } from 'neroflash-shared';
import type { ProbabilityBrainConfig } from './config';
import type { RouteFamilyStats } from './types';

function getHourBucket(timestampMs: number): string {
  const hour = new Date(timestampMs).getUTCHours();
  const end = (hour + 4) % 24;
  return `${String(hour).padStart(2, '0')}-${String(end).padStart(2, '0')}UTC`;
}

function getFreshnessBucket(freshnessMs: number, config: ProbabilityBrainConfig): BrainFeatureSnapshot['priceFreshnessBucket'] {
  if (freshnessMs <= config.priceFreshMs) {
    return 'fresh';
  }
  if (freshnessMs <= config.priceAgingMs) {
    return 'aging';
  }
  return 'stale';
}

function getGasRegime(gasCostUsd: number, config: ProbabilityBrainConfig): BrainFeatureSnapshot['gasRegime'] {
  if (gasCostUsd >= config.highGasUsd) {
    return 'high';
  }
  if (gasCostUsd <= config.highGasUsd / 2) {
    return 'low';
  }
  return 'normal';
}

function getLatencyBucket(latencyMs: number): BrainFeatureSnapshot['detectionLatencyBucket'] {
  if (latencyMs <= 500) {
    return 'fast';
  }
  if (latencyMs <= 2_000) {
    return 'normal';
  }
  return 'slow';
}

export function buildRouteFamily(route: Route, chain: string): string {
  return [
    chain,
    route.type,
    route.source,
    route.tokenPath.join('>'),
    route.poolAddresses.join('>')
  ].join('|');
}

export function buildFingerprintParts(input: {
  route: Route;
  chain: string;
  detectedAtMs: number;
  priceFreshnessMs: number;
  gasCostUsd: number;
  priceConfidence: BrainFeatureSnapshot['priceConfidence'];
  config: ProbabilityBrainConfig;
}): { fingerprint: string; routeFamily: string; hourBucket: string } {
  const routeFamily = buildRouteFamily(input.route, input.chain);
  const hourBucket = getHourBucket(input.detectedAtMs);
  const fingerprint = [
    routeFamily,
    hourBucket,
    getFreshnessBucket(input.priceFreshnessMs, input.config),
    getGasRegime(input.gasCostUsd, input.config),
    input.priceConfidence
  ].join('|');
  return { fingerprint, routeFamily, hourBucket };
}

export function buildFeatureSnapshot(input: {
  fingerprint: string;
  routeFamily: string;
  hourBucket: string;
  priceFreshnessMs: number;
  gasCostUsd: number;
  detectionLatencyMs: number;
  expectedProfitUsd: number;
  netProfitUsd: number;
  flashAmountUsd: number;
  priceConfidence: BrainFeatureSnapshot['priceConfidence'];
  fingerprintStats?: FingerprintStats;
  familyStats?: RouteFamilyStats;
  config: ProbabilityBrainConfig;
  isExplorationCandidate: boolean;
}): BrainFeatureSnapshot {
  const attempts = input.fingerprintStats?.attempts24h ?? 0;
  const wins = input.fingerprintStats?.wins24h ?? 0;
  const familyAttempts = input.familyStats?.attempts24h ?? 0;
  const familyWins = input.familyStats?.wins24h ?? 0;
  return {
    routeFamily: input.routeFamily,
    fingerprint: input.fingerprint,
    hourBucket: input.hourBucket,
    priceFreshnessBucket: getFreshnessBucket(input.priceFreshnessMs, input.config),
    gasRegime: getGasRegime(input.gasCostUsd, input.config),
    priceConfidence: input.priceConfidence,
    detectionLatencyBucket: getLatencyBucket(input.detectionLatencyMs),
    expectedProfitUsd: input.expectedProfitUsd,
    netProfitUsd: input.netProfitUsd,
    gasCostUsd: input.gasCostUsd,
    flashAmountUsd: input.flashAmountUsd,
    priceFreshnessMs: input.priceFreshnessMs,
    historyAttempts24h: attempts,
    historyWinRate24h: attempts > 0 ? wins / attempts : 0,
    historyRealizedPnl24h: input.fingerprintStats?.realizedPnl24h ?? 0,
    historyExpectedPnl24h: input.fingerprintStats?.expectedPnl24h ?? 0,
    historyAvgDrift24h: input.fingerprintStats?.avgDrift24h ?? 0,
    historyAvgScore24h: input.fingerprintStats?.avgScore24h ?? 0,
    historyAvgConfidence24h: input.fingerprintStats?.avgConfidence24h ?? 0,
    routeFamilyWinRate24h: familyAttempts > 0 ? familyWins / familyAttempts : 0,
    routeFamilyRealizedPnl24h: input.familyStats?.realizedPnl24h ?? 0,
    isFingerprintQuarantined: input.fingerprintStats?.quarantineStatus === 'active',
    isRouteFamilyDegraded:
      familyAttempts >= 4 &&
      (input.familyStats?.realizedPnl24h ?? 0) < 0 &&
      (familyAttempts === 0 ? 0 : familyWins / familyAttempts) < 0.35,
    isExplorationCandidate: input.isExplorationCandidate
  };
}
