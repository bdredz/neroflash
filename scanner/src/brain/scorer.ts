import type { BrainFeatureSnapshot, BrainRegime } from 'neroflash-shared';

export interface BrainScoreResult {
  score: number;
  confidence: number;
  explanation: string[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function regimePenalty(regime: BrainRegime): number {
  if (regime === 'price_feed_degraded' || regime === 'rpc_degraded' || regime === 'scanner_degraded') {
    return 0.24;
  }
  if (regime === 'gas_spike') {
    return 0.12;
  }
  if (regime === 'fast_market' || regime === 'dislocated') {
    return 0.05;
  }
  return 0;
}

export function scoreOpportunity(
  features: BrainFeatureSnapshot,
  regime: BrainRegime
): BrainScoreResult {
  let score = 0.45;
  const explanation: string[] = [];
  const priceConfidenceDelta = features.priceConfidence === 'high' ? 0.12 : features.priceConfidence === 'medium' ? 0.04 : -0.16;
  score += priceConfidenceDelta;
  explanation.push(`price_confidence=${features.priceConfidence}`);

  if (features.priceFreshnessBucket === 'fresh') {
    score += 0.08;
  } else if (features.priceFreshnessBucket === 'stale') {
    score -= 0.2;
  }
  explanation.push(`price_freshness=${features.priceFreshnessBucket}`);

  score += clamp(features.netProfitUsd / Math.max(features.expectedProfitUsd || 1, 1), -0.12, 0.18);
  explanation.push(`net_profit_usd=${features.netProfitUsd.toFixed(2)}`);

  score += clamp(features.historyRealizedPnl24h / 25, -0.18, 0.18);
  score += clamp((features.historyWinRate24h - 0.5) * 0.25, -0.12, 0.12);
  score -= clamp(features.historyAvgDrift24h / Math.max(features.expectedProfitUsd || 1, 1), 0, 0.18);

  if (features.isRouteFamilyDegraded) {
    score -= 0.14;
    explanation.push('route_family=degraded');
  }
  if (features.isFingerprintQuarantined) {
    score -= 0.45;
    explanation.push('fingerprint=quarantined');
  }
  if (features.gasRegime === 'high') {
    score -= 0.1;
  }
  if (features.detectionLatencyBucket === 'slow') {
    score -= 0.05;
  }

  score -= regimePenalty(regime);
  explanation.push(`regime=${regime}`);

  let confidence = 0.35;
  confidence += clamp(features.historyAttempts24h / 12, 0, 0.25);
  confidence += features.priceConfidence === 'high' ? 0.2 : features.priceConfidence === 'medium' ? 0.12 : 0;
  confidence += features.priceFreshnessBucket === 'fresh' ? 0.1 : features.priceFreshnessBucket === 'aging' ? 0.04 : 0;
  if (features.isRouteFamilyDegraded) {
    confidence -= 0.08;
  }
  confidence -= regimePenalty(regime) / 2;

  return {
    score: clamp(score, 0, 1),
    confidence: clamp(confidence, 0, 1),
    explanation
  };
}
