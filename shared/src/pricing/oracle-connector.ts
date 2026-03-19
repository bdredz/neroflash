import { getChainConfig } from '../constants';
import type { PriceQuote } from './types';

const ETH_USD_FEED_ENV: Record<string, string> = {
  base: 'CHAINLINK_ETH_USD_FEED_BASE',
  arbitrum: 'CHAINLINK_ETH_USD_FEED_ARBITRUM',
  zksync: 'CHAINLINK_ETH_USD_FEED_ZKSYNC'
};

const DECIMALS_SELECTOR = '0x313ce567';
const LATEST_ROUND_DATA_SELECTOR = '0xfeaf968c';

export class OracleConnector {
  private readonly decimalsCache = new Map<string, number>();

  async getEthUsdQuote(chain: string): Promise<PriceQuote | undefined> {
    const feedAddress = this.getEthUsdFeed(chain);
    if (!feedAddress) {
      return undefined;
    }

    const decimals = await this.getDecimals(chain, feedAddress);
    const roundData = await this.ethCall(chain, feedAddress, LATEST_ROUND_DATA_SELECTOR);
    const answer = parseSignedWord(roundData, 1);
    const updatedAt = parseUnsignedWord(roundData, 3);
    if (answer <= 0n || updatedAt <= 0n) {
      throw new Error(`Invalid oracle round for ${chain} ETH/USD`);
    }

    const timestamp = Number(updatedAt) * 1000;
    return {
      chain,
      pair: 'ETH/USD',
      price: Number(answer) / 10 ** decimals,
      timestamp,
      source: 'chainlink',
      confidence: 'high',
      freshnessMs: Math.max(Date.now() - timestamp, 0),
      degraded: false
    };
  }

  private async getDecimals(
    chain: string,
    feedAddress: string
  ): Promise<number> {
    const cacheKey = `${chain}:${feedAddress.toLowerCase()}`;
    const cached = this.decimalsCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const decimalsHex = await this.ethCall(chain, feedAddress, DECIMALS_SELECTOR);
    const normalized = Number(parseUnsignedWord(decimalsHex, 0));
    this.decimalsCache.set(cacheKey, normalized);
    return normalized;
  }

  private getEthUsdFeed(chain: string): string | undefined {
    const envKey = ETH_USD_FEED_ENV[chain];
    const feedAddress = envKey ? process.env[envKey] : undefined;
    return feedAddress;
  }

  private async ethCall(
    chain: string,
    to: string,
    data: string
  ): Promise<string> {
    const response = await fetch(getChainConfig(chain).httpRpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `${chain}-${Date.now()}`,
        method: 'eth_call',
        params: [{ to, data }, 'latest']
      })
    });
    if (!response.ok) {
      throw new Error(`Oracle RPC failed with status ${response.status}`);
    }

    const payload = (await response.json()) as {
      error?: { message?: string };
      result?: string;
    };
    if (payload.error?.message) {
      throw new Error(payload.error.message);
    }
    if (!payload.result || payload.result === '0x') {
      throw new Error(`Empty oracle response for ${chain}`);
    }
    return payload.result;
  }
}

function parseUnsignedWord(hex: string, index: number): bigint {
  return BigInt(getWord(hex, index));
}

function parseSignedWord(hex: string, index: number): bigint {
  const value = parseUnsignedWord(hex, index);
  const signBit = 1n << 255n;
  if ((value & signBit) === 0n) {
    return value;
  }
  return value - (1n << 256n);
}

function getWord(hex: string, index: number): string {
  const start = 2 + index * 64;
  const end = start + 64;
  return `0x${hex.slice(start, end)}`;
}
