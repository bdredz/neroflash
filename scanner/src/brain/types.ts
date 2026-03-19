import type {
  BrainDecision,
  BrainFeatureSnapshot,
  BrainRegime,
  FingerprintStats,
  GasEstimate,
  PriceHealthSnapshot,
  PriceQuote,
  ProfitabilityResult,
  Route
} from 'neroflash-shared';
import type { RuntimeHealthSnapshot } from '../monitoring/runtime-health';

export interface RouteFamilyStats {
  attempts24h: number;
  wins24h: number;
  realizedPnl24h: number;
}

export interface BrainCache {
  fingerprints: Map<string, FingerprintStats>;
  families: Map<string, RouteFamilyStats>;
}

export interface BrainEvaluationInput {
  paper: boolean;
  route: Route;
  priceQuote: PriceQuote;
  priceHealth?: PriceHealthSnapshot;
  gasEstimate: GasEstimate;
  profitability: ProfitabilityResult;
  detectedAtMs: number;
  runtimeSnapshot: RuntimeHealthSnapshot;
}

export interface BrainEvaluation {
  fingerprint: string;
  routeFamily: string;
  regime: BrainRegime;
  score: number;
  confidence: number;
  recommendedAction: BrainDecision;
  appliedAction: BrainDecision;
  explanation: string[];
  isExploration: boolean;
  features: BrainFeatureSnapshot;
}
