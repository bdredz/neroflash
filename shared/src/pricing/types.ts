export type PriceConfidence = 'high' | 'medium' | 'low';

export type PriceSource =
  | 'chainlink'
  | 'stable_parity'
  | 'env_fallback';

export interface PriceQuote {
  chain: string;
  pair: string;
  price: number;
  timestamp: number;
  source: PriceSource;
  confidence: PriceConfidence;
  freshnessMs: number;
  degraded: boolean;
}

export interface PriceHealthSnapshot {
  chain: string;
  pair: string;
  healthy: boolean;
  degraded: boolean;
  source?: PriceSource;
  confidence?: PriceConfidence;
  freshnessMs?: number;
  lastUpdated?: number;
  reason?: string;
}

export interface TokenPriceMapping {
  chain: string;
  address: string;
  symbol: string;
  isStable: boolean;
  isWrappedNative: boolean;
}
