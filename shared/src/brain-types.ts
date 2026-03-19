export type BrainMode = 'shadow' | 'paper' | 'live';

export type BrainDecision =
  | 'accept_live'
  | 'accept_paper'
  | 'explore_in_paper_only'
  | 'deprioritize'
  | 'reject'
  | 'quarantine_fingerprint'
  | 'quarantine_route_family';

export type BrainDecisionSource = 'guardrail' | 'brain';

export type BrainRegime =
  | 'calm'
  | 'normal'
  | 'fast_market'
  | 'dislocated'
  | 'gas_spike'
  | 'price_feed_degraded'
  | 'rpc_degraded'
  | 'scanner_degraded';

export type QuarantineStatus = 'clear' | 'active';

export interface BrainFeatureSnapshot {
  routeFamily: string;
  fingerprint: string;
  hourBucket: string;
  priceFreshnessBucket: 'fresh' | 'aging' | 'stale';
  gasRegime: 'low' | 'normal' | 'high';
  priceConfidence: 'high' | 'medium' | 'low';
  detectionLatencyBucket: 'fast' | 'normal' | 'slow';
  expectedProfitUsd: number;
  netProfitUsd: number;
  gasCostUsd: number;
  flashAmountUsd: number;
  priceFreshnessMs: number;
  historyAttempts24h: number;
  historyWinRate24h: number;
  historyRealizedPnl24h: number;
  historyExpectedPnl24h: number;
  historyAvgDrift24h: number;
  historyAvgScore24h: number;
  historyAvgConfidence24h: number;
  routeFamilyWinRate24h: number;
  routeFamilyRealizedPnl24h: number;
  isFingerprintQuarantined: boolean;
  isRouteFamilyDegraded: boolean;
  isExplorationCandidate: boolean;
}

export interface RouteDecisionRecord {
  id?: number;
  timestamp: number;
  chain: string;
  pairId: number | null;
  routeType: string;
  routeSource: string;
  routeKey: string;
  routeFamily: string;
  fingerprint: string;
  featuresJson: string;
  regime: BrainRegime;
  brainScore: number | null;
  scoreConfidence: number | null;
  recommendedAction: BrainDecision;
  appliedAction: BrainDecision;
  decisionSource: BrainDecisionSource;
  rejectionReasonsJson: string;
  expectedProfitUsd: number;
  gasCostUsd: number;
  flashAmount: string;
  explanationJson: string;
  policyVersion: string;
  isExploration: number;
  tradeStatus?: string | null;
  actualPnl?: number | null;
  evaluatedAt?: number | null;
}

export interface FingerprintStats {
  fingerprint: string;
  chain: string;
  routeFamily: string;
  attempts1h: number;
  attempts24h: number;
  paperAccepts24h: number;
  liveAccepts24h: number;
  wins24h: number;
  reverts24h: number;
  realizedPnl24h: number;
  expectedPnl24h: number;
  avgDrift24h: number;
  avgScore24h: number;
  avgConfidence24h: number;
  lastSeenAt: number;
  quarantineStatus: QuarantineStatus;
  quarantineReason?: string | null;
  quarantineUntil?: number | null;
  updatedAt: number;
}

export interface FingerprintPerformanceRollup {
  fingerprint: string;
  chain: string;
  routeFamily: string;
  attempts1h: number;
  attempts24h: number;
  paperAccepts24h: number;
  liveAccepts24h: number;
  wins24h: number;
  reverts24h: number;
  realizedPnl24h: number;
  expectedPnl24h: number;
  avgDrift24h: number;
  avgScore24h: number;
  avgConfidence24h: number;
  lastSeenAt: number;
}

export interface BrainActionRecord {
  id?: number;
  timestamp: number;
  chain: string;
  actionType: string;
  fingerprint?: string | null;
  routeFamily?: string | null;
  oldValue: string;
  newValue: string;
  reason: string;
  evidenceJson: string;
  policyVersion: string;
}

export interface BrainReviewSummary {
  chain: string;
  reviewedAt: number;
  regime: BrainRegime;
  activeQuarantines: number;
  newlyQuarantined: string[];
  recoveredFingerprints: string[];
  degradedRouteFamilies: string[];
  hotFingerprints: string[];
}

export interface BrainHealthSummary {
  chain: string;
  mode: BrainMode;
  policyVersion: string;
  lastReviewAt: number;
  regime: BrainRegime;
  degraded: boolean;
  activeQuarantines: number;
  routeDecisions24h: number;
  reviewIntervalMs: number;
  lastError?: string;
}
