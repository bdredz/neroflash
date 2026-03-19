import type { BrainDecision, BrainMode, BrainRegime } from 'neroflash-shared';
import type { ProbabilityBrainConfig } from './config';
import type { BrainScoreResult } from './scorer';
import type { BrainEvaluationInput } from './types';

function isDegradedRegime(regime: BrainRegime): boolean {
  return regime === 'price_feed_degraded' || regime === 'rpc_degraded' || regime === 'scanner_degraded';
}

function getExplorationBucket(fingerprint: string): number {
  let hash = 0;
  for (let i = 0; i < fingerprint.length; i += 1) {
    hash = (hash * 31 + fingerprint.charCodeAt(i)) >>> 0;
  }
  return hash % 100;
}

function getRecommendedAction(
  input: BrainEvaluationInput,
  score: BrainScoreResult,
  config: ProbabilityBrainConfig,
  isFingerprintQuarantined: boolean,
  isRouteFamilyDegraded: boolean,
  fingerprint: string
): { recommendedAction: BrainDecision; isExploration: boolean } {
  if (isFingerprintQuarantined) {
    return { recommendedAction: 'quarantine_fingerprint', isExploration: false };
  }
  if (isRouteFamilyDegraded && score.score < config.paperScoreMin) {
    return { recommendedAction: 'quarantine_route_family', isExploration: false };
  }
  if (!isDegradedRegime(input.runtimeSnapshot.regime) &&
      score.score >= config.liveScoreMin &&
      score.confidence >= config.liveConfidenceMin) {
    return { recommendedAction: 'accept_live', isExploration: false };
  }
  if (score.score >= config.paperScoreMin && score.confidence >= config.paperConfidenceMin) {
    return { recommendedAction: 'accept_paper', isExploration: false };
  }
  const isExploration = getExplorationBucket(fingerprint) < Math.round(config.explorationRate * 100);
  if (isExploration && score.score >= config.exploreScoreMin) {
    return { recommendedAction: 'explore_in_paper_only', isExploration: true };
  }
  if (score.score >= 0.35) {
    return { recommendedAction: 'deprioritize', isExploration: false };
  }
  return { recommendedAction: 'reject', isExploration: false };
}

export function applyBrainPolicy(input: {
  paper: boolean;
  mode: BrainMode;
  score: BrainScoreResult;
  regime: BrainRegime;
  config: ProbabilityBrainConfig;
  isFingerprintQuarantined: boolean;
  isRouteFamilyDegraded: boolean;
  fingerprint: string;
}): { recommendedAction: BrainDecision; appliedAction: BrainDecision; isExploration: boolean } {
  const recommended = getRecommendedAction(
    {
      paper: input.paper,
      route: {} as BrainEvaluationInput['route'],
      priceQuote: {} as BrainEvaluationInput['priceQuote'],
      gasEstimate: {} as BrainEvaluationInput['gasEstimate'],
      profitability: {} as BrainEvaluationInput['profitability'],
      detectedAtMs: 0,
      runtimeSnapshot: { regime: input.regime } as BrainEvaluationInput['runtimeSnapshot']
    },
    input.score,
    input.config,
    input.isFingerprintQuarantined,
    input.isRouteFamilyDegraded,
    input.fingerprint
  );

  if (input.mode === 'shadow') {
    return {
      recommendedAction: recommended.recommendedAction,
      appliedAction: input.paper ? 'accept_paper' : 'accept_live',
      isExploration: recommended.isExploration
    };
  }

  if (input.mode === 'paper' && !input.paper) {
    return {
      recommendedAction: recommended.recommendedAction,
      appliedAction: 'accept_live',
      isExploration: recommended.isExploration
    };
  }

  if (input.paper) {
    if (recommended.recommendedAction === 'accept_live' || recommended.recommendedAction === 'accept_paper') {
      return { recommendedAction: recommended.recommendedAction, appliedAction: 'accept_paper', isExploration: recommended.isExploration };
    }
    return {
      recommendedAction: recommended.recommendedAction,
      appliedAction: recommended.recommendedAction,
      isExploration: recommended.isExploration
    };
  }

  if (recommended.recommendedAction === 'accept_live') {
    return { recommendedAction: 'accept_live', appliedAction: 'accept_live', isExploration: false };
  }
  return {
    recommendedAction: recommended.recommendedAction,
    appliedAction: 'reject',
    isExploration: recommended.isExploration
  };
}
