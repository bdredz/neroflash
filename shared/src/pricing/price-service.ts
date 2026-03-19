import { getChainConfig } from '../constants';
import { OracleConnector } from './oracle-connector';
import {
  getTokenPriceMapping,
  isStableToken,
  isWrappedNativeToken
} from './token-map';
import type { PriceConfidence, PriceHealthSnapshot, PriceQuote } from './types';

export interface PriceServiceOptions {
  maxAgeMs?: number;
  allowDegradedFallback?: boolean;
}

export class PriceService {
  private readonly quotes = new Map<string, PriceQuote>();
  private readonly health = new Map<string, PriceHealthSnapshot>();
  private readonly maxAgeMs: number;
  private readonly allowDegradedFallback: boolean;

  constructor(
    private readonly oracleConnector: OracleConnector = new OracleConnector(),
    options: PriceServiceOptions = {}
  ) {
    // Chainlink L2 feeds (Base/Arbitrum/ZKsync) have a ~20-27 min heartbeat
    // with 0.5% deviation trigger. Default max age must accommodate this.
    this.maxAgeMs = options.maxAgeMs ?? Number(process.env.PRICE_MAX_AGE_MS ?? 1_800_000);
    this.allowDegradedFallback =
      options.allowDegradedFallback ??
      process.env.ALLOW_DEGRADED_PRICE_FALLBACK === 'true';
  }

  async getEthUsd(chain: string): Promise<PriceQuote | undefined> {
    const cacheKey = this.getCacheKey(chain, 'ETH/USD');
    const cached = this.quotes.get(cacheKey);
    const refreshedCached = cached ? this.refreshQuote(cached) : undefined;
    const chainMaxAge = this.getMaxAgeForChain(chain);
    if (refreshedCached && refreshedCached.freshnessMs <= chainMaxAge) {
      return this.storeQuote(cacheKey, refreshedCached);
    }

    try {
      const quote = await this.oracleConnector.getEthUsdQuote(chain);
      if (quote) {
        return this.storeQuote(cacheKey, quote);
      }
    } catch (error) {
      this.setFailedHealth(chain, error);
    }

    const fallback = this.getFallbackQuote(chain);
    if (fallback) {
      return this.storeQuote(cacheKey, fallback);
    }

    this.health.set(cacheKey, {
      chain,
      pair: 'ETH/USD',
      healthy: false,
      degraded: false,
      reason: 'No live ETH/USD quote available'
    });
    return undefined;
  }

  async getTokenUsd(
    tokenAddress: string,
    chain: string
  ): Promise<PriceQuote | undefined> {
    const chainId = getChainConfig(chain).chainId;
    if (isWrappedNativeToken(chainId, tokenAddress)) {
      return this.getEthUsd(chain);
    }

    if (isStableToken(chainId, tokenAddress)) {
      const timestamp = Date.now();
      return {
        chain,
        pair: `${getTokenPriceMapping(chainId, tokenAddress)?.symbol ?? 'USD'}/USD`,
        price: 1,
        timestamp,
        source: 'stable_parity',
        confidence: 'medium',
        freshnessMs: 0,
        degraded: false
      };
    }

    return undefined;
  }

  async getPairPrice(
    baseToken: string,
    quoteToken: string,
    chain: string
  ): Promise<PriceQuote | undefined> {
    const [baseQuote, quoteQuote] = await Promise.all([
      this.getTokenUsd(baseToken, chain),
      this.getTokenUsd(quoteToken, chain)
    ]);

    if (!baseQuote || !quoteQuote || quoteQuote.price <= 0) {
      return undefined;
    }

    const timestamp = Math.min(baseQuote.timestamp, quoteQuote.timestamp);
    return {
      chain,
      pair: `${this.getSymbol(chain, baseToken)}/${this.getSymbol(chain, quoteToken)}`,
      price: baseQuote.price / quoteQuote.price,
      timestamp,
      source: baseQuote.source,
      confidence: this.getLowerConfidence(baseQuote.confidence, quoteQuote.confidence),
      freshnessMs: Math.max(Date.now() - timestamp, 0),
      degraded: baseQuote.degraded || quoteQuote.degraded
    };
  }

  isFresh(pair: string, chain: string): boolean {
    const quote = this.quotes.get(this.getCacheKey(chain, pair));
    return Boolean(quote && this.refreshQuote(quote).freshnessMs <= this.getMaxAgeForChain(chain));
  }

  getConfidence(pair: string, chain: string): PriceConfidence | undefined {
    return this.quotes.get(this.getCacheKey(chain, pair))?.confidence;
  }

  getHealth(pair: string, chain: string): PriceHealthSnapshot | undefined {
    const cacheKey = this.getCacheKey(chain, pair);
    const quote = this.quotes.get(cacheKey);
    if (quote) {
      const refreshed = this.refreshQuote(quote);
      return {
        chain,
        pair,
        healthy: refreshed.freshnessMs <= this.getMaxAgeForChain(chain) && refreshed.confidence !== 'low',
        degraded: refreshed.degraded,
        source: refreshed.source,
        confidence: refreshed.confidence,
        freshnessMs: refreshed.freshnessMs,
        lastUpdated: refreshed.timestamp,
        reason: refreshed.degraded ? 'Fallback pricing active' : undefined
      };
    }

    return this.health.get(cacheKey);
  }

  private getFallbackQuote(chain: string): PriceQuote | undefined {
    if (!this.allowDegradedFallback) {
      return undefined;
    }

    const fallbackRaw = process.env.ETH_PRICE_USD;
    const fallbackPrice = fallbackRaw ? Number(fallbackRaw) : undefined;
    if (!fallbackPrice || !Number.isFinite(fallbackPrice) || fallbackPrice <= 0) {
      return undefined;
    }

    return {
      chain,
      pair: 'ETH/USD',
      price: fallbackPrice,
      timestamp: Date.now(),
      source: 'env_fallback',
      confidence: 'low',
      freshnessMs: 0,
      degraded: true
    };
  }

  private storeQuote(cacheKey: string, quote: PriceQuote): PriceQuote {
    const refreshed = this.refreshQuote(quote);
    this.quotes.set(cacheKey, refreshed);
    this.health.set(cacheKey, {
      chain: refreshed.chain,
      pair: refreshed.pair,
      healthy: refreshed.freshnessMs <= this.getMaxAgeForChain(refreshed.chain) && refreshed.confidence !== 'low',
      degraded: refreshed.degraded,
      source: refreshed.source,
      confidence: refreshed.confidence,
      freshnessMs: refreshed.freshnessMs,
      lastUpdated: refreshed.timestamp,
      reason: refreshed.degraded ? 'Fallback pricing active' : undefined
    });
    return refreshed;
  }

  private refreshQuote(quote: PriceQuote): PriceQuote {
    return {
      ...quote,
      freshnessMs: Math.max(Date.now() - quote.timestamp, 0)
    };
  }

  private setFailedHealth(chain: string, error: unknown): void {
    this.health.set(this.getCacheKey(chain, 'ETH/USD'), {
      chain,
      pair: 'ETH/USD',
      healthy: false,
      degraded: false,
      reason: error instanceof Error ? error.message : 'Unknown pricing error'
    });
  }

  private getCacheKey(chain: string, pair: string): string {
    return `${chain}:${pair}`;
  }

  private getLowerConfidence(
    left: PriceConfidence,
    right: PriceConfidence
  ): PriceConfidence {
    const ranking: Record<PriceConfidence, number> = {
      high: 3,
      medium: 2,
      low: 1
    };
    return ranking[left] <= ranking[right] ? left : right;
  }

  /** Returns the chain-specific max age if configured, else the global default. */
  private getMaxAgeForChain(chain: string): number {
    try {
      const config = getChainConfig(chain);
      return config.priceMaxAgeMs ?? this.maxAgeMs;
    } catch {
      return this.maxAgeMs;
    }
  }

  private getSymbol(chain: string, tokenAddress: string): string {
    const chainId = getChainConfig(chain).chainId;
    return getTokenPriceMapping(chainId, tokenAddress)?.symbol ?? tokenAddress;
  }
}
