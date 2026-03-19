import type { BrainDecision, BrainHealthSummary, BrainReviewSummary, BrainRegime, FingerprintStats } from 'neroflash-shared';
import {
  getFingerprintPerformanceRollups,
  getFingerprintStats,
  getRouteDecisionsSince,
  insertBrainAction,
  insertRouteDecision,
  setSystemState,
  updateRouteDecisionOutcome,
  upsertFingerprintStats
} from 'neroflash-shared';
import type { Logger } from 'pino';
import { formatEther } from 'viem';
import { getProbabilityBrainConfig, type ProbabilityBrainConfig } from './config';
import { buildFeatureSnapshot, buildFingerprintParts } from './fingerprint';
import { applyBrainPolicy } from './policy';
import { scoreOpportunity } from './scorer';
import type { BrainCache, BrainEvaluation, BrainEvaluationInput, RouteFamilyStats } from './types';
import type { RuntimeHealthSnapshot } from '../monitoring/runtime-health';

function toUsd(amountWei: bigint, ethPriceUsd: number): number {
  return Number(formatEther(amountWei)) * ethPriceUsd;
}

function getRegime(
  runtimeSnapshot: RuntimeHealthSnapshot,
  gasCostUsd: number,
  config: ProbabilityBrainConfig
): BrainRegime {
  if (runtimeSnapshot.price?.healthy === false) return 'price_feed_degraded';
  if (runtimeSnapshot.rpc.healthy === false) return 'rpc_degraded';
  if (runtimeSnapshot.dbWrite.healthy === false) return 'scanner_degraded';
  if (gasCostUsd >= config.highGasUsd) return 'gas_spike';
  if (runtimeSnapshot.routeStats.detected > 0 && runtimeSnapshot.routeStats.accepted === 0) {
    return 'fast_market';
  }
  return 'normal';
}

function buildFamilyCache(stats: FingerprintStats[]): Map<string, RouteFamilyStats> {
  const families = new Map<string, RouteFamilyStats>();
  for (const item of stats) {
    const current = families.get(item.routeFamily) ?? { attempts24h: 0, wins24h: 0, realizedPnl24h: 0 };
    current.attempts24h += item.attempts24h;
    current.wins24h += item.wins24h;
    current.realizedPnl24h += item.realizedPnl24h;
    families.set(item.routeFamily, current);
  }
  return families;
}

function getRouteDecisionActionForGuardrail(reasons: string[]): BrainDecision {
  return reasons.includes('system_paused') ? 'reject' : 'deprioritize';
}

export class ProbabilityBrain {
  private readonly config = getProbabilityBrainConfig();
  private readonly cache: BrainCache = { fingerprints: new Map(), families: new Map() };
  private reviewTimer?: NodeJS.Timeout;

  constructor(private readonly chain: string, private readonly logger: Logger) {}

  start(getRuntimeSnapshot: () => RuntimeHealthSnapshot): void {
    this.refreshCache();
    void this.runReviewCycle(getRuntimeSnapshot);
    this.reviewTimer = setInterval(() => {
      void this.runReviewCycle(getRuntimeSnapshot);
    }, this.config.reviewIntervalMs);
  }

  stop(): void {
    if (this.reviewTimer) {
      clearInterval(this.reviewTimer);
    }
  }

  evaluate(input: BrainEvaluationInput): BrainEvaluation {
    const runtimeSnapshot = input.runtimeSnapshot;
    const routeFamilySeed = buildFingerprintParts({
      route: input.route,
      chain: this.chain,
      detectedAtMs: input.detectedAtMs,
      priceFreshnessMs: input.priceQuote.freshnessMs,
      gasCostUsd: input.gasEstimate.gasCostUsd,
      priceConfidence: input.priceQuote.confidence,
      config: this.config
    });
    const fingerprintStats = this.cache.fingerprints.get(routeFamilySeed.fingerprint);
    const familyStats = this.cache.families.get(routeFamilySeed.routeFamily);
    const features = buildFeatureSnapshot({
      fingerprint: routeFamilySeed.fingerprint,
      routeFamily: routeFamilySeed.routeFamily,
      hourBucket: routeFamilySeed.hourBucket,
      priceFreshnessMs: input.priceQuote.freshnessMs,
      gasCostUsd: input.gasEstimate.gasCostUsd,
      detectionLatencyMs: Date.now() - input.detectedAtMs,
      expectedProfitUsd: toUsd(input.route.expectedProfit, input.priceQuote.price),
      netProfitUsd: input.profitability.netProfitUsd,
      flashAmountUsd: toUsd(input.route.inputAmount, input.priceQuote.price),
      priceConfidence: input.priceQuote.confidence,
      fingerprintStats,
      familyStats,
      config: this.config,
      isExplorationCandidate: (fingerprintStats?.attempts24h ?? 0) < 3
    });
    const regime = getRegime(runtimeSnapshot, input.gasEstimate.gasCostUsd, this.config);
    const snapshotWithRegime = { ...runtimeSnapshot, regime };
    const scoring = scoreOpportunity(features, regime);
    const policy = applyBrainPolicy({
      paper: input.paper,
      mode: this.config.mode,
      score: scoring,
      regime,
      config: this.config,
      isFingerprintQuarantined: features.isFingerprintQuarantined,
      isRouteFamilyDegraded: features.isRouteFamilyDegraded,
      fingerprint: features.fingerprint
    });
    return {
      fingerprint: features.fingerprint,
      routeFamily: features.routeFamily,
      regime,
      score: scoring.score,
      confidence: scoring.confidence,
      recommendedAction: policy.recommendedAction,
      appliedAction: policy.appliedAction,
      explanation: scoring.explanation,
      isExploration: policy.isExploration,
      features
    };
  }

  recordDecision(input: {
    route: BrainEvaluationInput['route'];
    evaluation: BrainEvaluation;
    expectedProfitUsd: number;
    gasCostUsd: number;
  }): number {
    return insertRouteDecision({
      timestamp: Math.floor(Date.now() / 1000),
      chain: this.chain,
      pairId: input.route.pairId ?? 0,
      routeType: input.route.type,
      routeSource: input.route.source,
      routeKey: input.route.pairKey,
      routeFamily: input.evaluation.routeFamily,
      fingerprint: input.evaluation.fingerprint,
      featuresJson: JSON.stringify(input.evaluation.features),
      regime: input.evaluation.regime,
      brainScore: input.evaluation.score,
      scoreConfidence: input.evaluation.confidence,
      recommendedAction: input.evaluation.recommendedAction,
      appliedAction: input.evaluation.appliedAction,
      decisionSource: 'brain',
      rejectionReasonsJson: '[]',
      expectedProfitUsd: input.expectedProfitUsd,
      gasCostUsd: input.gasCostUsd,
      flashAmount: input.route.inputAmount.toString(),
      explanationJson: JSON.stringify(input.evaluation.explanation),
      policyVersion: this.config.policyVersion,
      isExploration: input.evaluation.isExploration ? 1 : 0,
      tradeStatus: null,
      actualPnl: null,
      evaluatedAt: null
    });
  }

  recordGuardrailDecision(input: {
    route: BrainEvaluationInput['route'];
    priceQuote: BrainEvaluationInput['priceQuote'];
    reasons: string[];
    expectedProfitUsd: number;
    gasCostUsd?: number;
  }): void {
    const parts = buildFingerprintParts({
      route: input.route,
      chain: this.chain,
      detectedAtMs: Date.now(),
      priceFreshnessMs: input.priceQuote.freshnessMs,
      gasCostUsd: input.gasCostUsd ?? 0,
      priceConfidence: input.priceQuote.confidence,
      config: this.config
    });
    insertRouteDecision({
      timestamp: Math.floor(Date.now() / 1000),
      chain: this.chain,
      pairId: input.route.pairId ?? 0,
      routeType: input.route.type,
      routeSource: input.route.source,
      routeKey: input.route.pairKey,
      routeFamily: parts.routeFamily,
      fingerprint: parts.fingerprint,
      featuresJson: '{}',
      regime: 'normal',
      brainScore: null,
      scoreConfidence: null,
      recommendedAction: getRouteDecisionActionForGuardrail(input.reasons),
      appliedAction: 'reject',
      decisionSource: 'guardrail',
      rejectionReasonsJson: JSON.stringify(input.reasons),
      expectedProfitUsd: input.expectedProfitUsd,
      gasCostUsd: input.gasCostUsd ?? 0,
      flashAmount: input.route.inputAmount.toString(),
      explanationJson: JSON.stringify(input.reasons),
      policyVersion: this.config.policyVersion,
      isExploration: 0,
      tradeStatus: null,
      actualPnl: null,
      evaluatedAt: null
    });
  }

  recordOutcome(decisionId: number, tradeStatus: string, actualPnl: number): void {
    updateRouteDecisionOutcome(decisionId, {
      tradeStatus,
      actualPnl,
      evaluatedAt: Math.floor(Date.now() / 1000)
    });
  }

  private refreshCache(): void {
    const stats = getFingerprintStats(this.chain);
    this.cache.fingerprints = new Map(stats.map((item) => [item.fingerprint, item]));
    this.cache.families = buildFamilyCache(stats);
  }

  private async runReviewCycle(getRuntimeSnapshot: () => RuntimeHealthSnapshot): Promise<void> {
    const nowSeconds = Math.floor(Date.now() / 1000);
    try {
      const rollups = getFingerprintPerformanceRollups(this.chain, nowSeconds - 3_600, nowSeconds - 86_400);
      const previous = new Map(getFingerprintStats(this.chain).map((item) => [item.fingerprint, item]));
      const newlyQuarantined: string[] = [];
      const recoveredFingerprints: string[] = [];

      for (const rollup of rollups) {
        const previousStats = previous.get(rollup.fingerprint);
        const revertRate = rollup.attempts24h > 0 ? rollup.reverts24h / rollup.attempts24h : 0;
        const shouldQuarantine =
          rollup.attempts24h >= this.config.quarantineMinAttempts &&
          (revertRate >= this.config.quarantineMaxRevertRate ||
            rollup.realizedPnl24h <= this.config.quarantineMinRealizedPnl);
        const isActive = previousStats?.quarantineStatus === 'active' &&
          (previousStats.quarantineUntil ?? 0) > nowSeconds;

        const nextStats: FingerprintStats = {
          ...rollup,
          quarantineStatus: shouldQuarantine || isActive ? 'active' : 'clear',
          quarantineReason: shouldQuarantine ? 'underperforming_fingerprint' : null,
          quarantineUntil: shouldQuarantine ? nowSeconds + Math.floor(this.config.quarantineCooldownMs / 1000) : null,
          updatedAt: nowSeconds
        };
        upsertFingerprintStats(nextStats);

        if (nextStats.quarantineStatus === 'active' && previousStats?.quarantineStatus !== 'active') {
          newlyQuarantined.push(nextStats.fingerprint);
          insertBrainAction({
            timestamp: nowSeconds,
            chain: this.chain,
            actionType: 'quarantine_fingerprint',
            fingerprint: nextStats.fingerprint,
            routeFamily: nextStats.routeFamily,
            oldValue: previousStats?.quarantineStatus ?? 'clear',
            newValue: 'active',
            reason: nextStats.quarantineReason ?? 'underperforming_fingerprint',
            evidenceJson: JSON.stringify(nextStats),
            policyVersion: this.config.policyVersion
          });
        }

        if (nextStats.quarantineStatus === 'clear' && previousStats?.quarantineStatus === 'active') {
          recoveredFingerprints.push(nextStats.fingerprint);
          insertBrainAction({
            timestamp: nowSeconds,
            chain: this.chain,
            actionType: 'recover_fingerprint',
            fingerprint: nextStats.fingerprint,
            routeFamily: nextStats.routeFamily,
            oldValue: 'active',
            newValue: 'clear',
            reason: 'cooldown_elapsed',
            evidenceJson: JSON.stringify(nextStats),
            policyVersion: this.config.policyVersion
          });
        }
      }

      this.refreshCache();
      const runtimeSnapshot = getRuntimeSnapshot();
      const regime = getRegime(runtimeSnapshot, 0, this.config);
      const activeQuarantines = getFingerprintStats(this.chain).filter((item) => item.quarantineStatus === 'active');
      const hotFingerprints = rollups
        .filter((item) => item.attempts24h >= 3 && item.realizedPnl24h > 0)
        .sort((a, b) => b.realizedPnl24h - a.realizedPnl24h)
        .slice(0, 5)
        .map((item) => item.fingerprint);
      const degradedRouteFamilies = [...new Set(
        rollups
          .filter((item) => item.attempts24h >= 4 && item.realizedPnl24h < 0)
          .map((item) => item.routeFamily)
      )];

      const review: BrainReviewSummary = {
        chain: this.chain,
        reviewedAt: nowSeconds,
        regime,
        activeQuarantines: activeQuarantines.length,
        newlyQuarantined,
        recoveredFingerprints,
        degradedRouteFamilies,
        hotFingerprints
      };
      const health: BrainHealthSummary = {
        chain: this.chain,
        mode: this.config.mode,
        policyVersion: this.config.policyVersion,
        lastReviewAt: nowSeconds,
        regime,
        degraded: regime !== 'normal' && regime !== 'calm',
        activeQuarantines: activeQuarantines.length,
        routeDecisions24h: rollups.reduce((total, item) => total + item.attempts24h, 0),
        reviewIntervalMs: this.config.reviewIntervalMs
      };
      setSystemState(`brain_review_${this.chain}`, JSON.stringify(review));
      setSystemState(`brain_health_${this.chain}`, JSON.stringify(health));
    } catch (error) {
      this.logger.error({ chain: this.chain, err: error instanceof Error ? error.message : error }, 'probability brain review failed');
      setSystemState(`brain_health_${this.chain}`, JSON.stringify({
        chain: this.chain,
        mode: this.config.mode,
        policyVersion: this.config.policyVersion,
        lastReviewAt: nowSeconds,
        regime: 'scanner_degraded',
        degraded: true,
        activeQuarantines: 0,
        routeDecisions24h: getRouteDecisionsSince(nowSeconds - 86_400, this.chain).length,
        reviewIntervalMs: this.config.reviewIntervalMs,
        lastError: error instanceof Error ? error.message : 'Unknown review error'
      } satisfies BrainHealthSummary));
    }
  }
}
