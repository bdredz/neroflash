import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreOpportunity } from './scorer';
import { buildFeatureSnapshot } from './fingerprint';
import { getProbabilityBrainConfig } from './config';
import { applyBrainPolicy } from './policy';

test('scoreOpportunity favors healthy profitable fingerprints', () => {
  const config = getProbabilityBrainConfig();
  const features = buildFeatureSnapshot({
    fingerprint: 'fp',
    routeFamily: 'family',
    hourBucket: '12-16UTC',
    priceFreshnessMs: 30_000,
    gasCostUsd: 1,
    detectionLatencyMs: 200,
    expectedProfitUsd: 12,
    netProfitUsd: 9,
    flashAmountUsd: 500,
    priceConfidence: 'high',
    fingerprintStats: {
      fingerprint: 'fp',
      chain: 'base',
      routeFamily: 'family',
      attempts1h: 3,
      attempts24h: 8,
      paperAccepts24h: 6,
      liveAccepts24h: 0,
      wins24h: 6,
      reverts24h: 1,
      realizedPnl24h: 18,
      expectedPnl24h: 20,
      avgDrift24h: 1,
      avgScore24h: 0.7,
      avgConfidence24h: 0.68,
      lastSeenAt: 1,
      quarantineStatus: 'clear',
      quarantineReason: null,
      quarantineUntil: null,
      updatedAt: 1
    },
    familyStats: { attempts24h: 10, wins24h: 7, realizedPnl24h: 24 },
    config,
    isExplorationCandidate: false
  });
  const scored = scoreOpportunity(features, 'normal');
  assert.ok(scored.score > 0.6);
  assert.ok(scored.confidence > 0.6);
});

test('scoreOpportunity penalizes degraded fingerprints', () => {
  const config = getProbabilityBrainConfig();
  const features = buildFeatureSnapshot({
    fingerprint: 'fp',
    routeFamily: 'family',
    hourBucket: '12-16UTC',
    priceFreshnessMs: 800_000,
    gasCostUsd: 12,
    detectionLatencyMs: 3_000,
    expectedProfitUsd: 2,
    netProfitUsd: 0.3,
    flashAmountUsd: 500,
    priceConfidence: 'low',
    fingerprintStats: {
      fingerprint: 'fp',
      chain: 'base',
      routeFamily: 'family',
      attempts1h: 2,
      attempts24h: 9,
      paperAccepts24h: 5,
      liveAccepts24h: 0,
      wins24h: 1,
      reverts24h: 6,
      realizedPnl24h: -12,
      expectedPnl24h: 10,
      avgDrift24h: 8,
      avgScore24h: 0.2,
      avgConfidence24h: 0.3,
      lastSeenAt: 1,
      quarantineStatus: 'active',
      quarantineReason: 'underperforming',
      quarantineUntil: 1,
      updatedAt: 1
    },
    familyStats: { attempts24h: 12, wins24h: 2, realizedPnl24h: -20 },
    config,
    isExplorationCandidate: false
  });
  const scored = scoreOpportunity(features, 'price_feed_degraded');
  assert.ok(scored.score < 0.3);
  assert.ok(scored.confidence < 0.5);
});

test('applyBrainPolicy preserves speed-safe shadow mode', () => {
  const config = getProbabilityBrainConfig();
  const applied = applyBrainPolicy({
    paper: true,
    mode: 'shadow',
    score: { score: 0.1, confidence: 0.1, explanation: [] },
    regime: 'normal',
    config,
    isFingerprintQuarantined: true,
    isRouteFamilyDegraded: false,
    fingerprint: 'fp'
  });
  assert.equal(applied.recommendedAction, 'quarantine_fingerprint');
  assert.equal(applied.appliedAction, 'accept_paper');
});
