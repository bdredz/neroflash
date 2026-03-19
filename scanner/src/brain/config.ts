import type { BrainMode } from 'neroflash-shared';

export interface ProbabilityBrainConfig {
  mode: BrainMode;
  policyVersion: string;
  reviewIntervalMs: number;
  priceFreshMs: number;
  priceAgingMs: number;
  highGasUsd: number;
  paperScoreMin: number;
  liveScoreMin: number;
  paperConfidenceMin: number;
  liveConfidenceMin: number;
  exploreScoreMin: number;
  explorationRate: number;
  quarantineMinAttempts: number;
  quarantineMaxRevertRate: number;
  quarantineMinRealizedPnl: number;
  quarantineCooldownMs: number;
}

function getMode(): BrainMode {
  const value = process.env.PROBABILITY_BRAIN_MODE;
  if (value === 'paper' || value === 'live') {
    return value;
  }
  return 'shadow';
}

function toNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getProbabilityBrainConfig(): ProbabilityBrainConfig {
  return {
    mode: getMode(),
    policyVersion: process.env.PROBABILITY_BRAIN_POLICY_VERSION ?? 'brain-v1',
    reviewIntervalMs: toNumber(process.env.PROBABILITY_BRAIN_REVIEW_INTERVAL_MS, 300_000),
    priceFreshMs: toNumber(process.env.PROBABILITY_BRAIN_PRICE_FRESH_MS, 120_000),
    priceAgingMs: toNumber(process.env.PROBABILITY_BRAIN_PRICE_AGING_MS, 600_000),
    highGasUsd: toNumber(process.env.PROBABILITY_BRAIN_HIGH_GAS_USD, 8),
    paperScoreMin: toNumber(process.env.PROBABILITY_BRAIN_PAPER_SCORE_MIN, 0.56),
    liveScoreMin: toNumber(process.env.PROBABILITY_BRAIN_LIVE_SCORE_MIN, 0.72),
    paperConfidenceMin: toNumber(process.env.PROBABILITY_BRAIN_PAPER_CONF_MIN, 0.5),
    liveConfidenceMin: toNumber(process.env.PROBABILITY_BRAIN_LIVE_CONF_MIN, 0.72),
    exploreScoreMin: toNumber(process.env.PROBABILITY_BRAIN_EXPLORE_SCORE_MIN, 0.48),
    explorationRate: toNumber(process.env.PROBABILITY_BRAIN_EXPLORATION_RATE, 0.08),
    quarantineMinAttempts: toNumber(process.env.PROBABILITY_BRAIN_QUARANTINE_MIN_ATTEMPTS, 6),
    quarantineMaxRevertRate: toNumber(process.env.PROBABILITY_BRAIN_QUARANTINE_MAX_REVERT_RATE, 0.55),
    quarantineMinRealizedPnl: toNumber(process.env.PROBABILITY_BRAIN_QUARANTINE_MIN_REALIZED_PNL, -5),
    quarantineCooldownMs: toNumber(process.env.PROBABILITY_BRAIN_QUARANTINE_COOLDOWN_MS, 3_600_000)
  };
}
