import { TOKENS } from '../constants';
import type { TokenPriceMapping } from './types';

const WRAPPED_NATIVE_SYMBOLS = new Set(['ETH', 'WETH']);
const STABLE_SYMBOLS = new Set(['USDC', 'USDBC', 'USDT', 'DAI']);

function getTokenKey(chain: string, address: string): string {
  return `${chain}:${address.toLowerCase()}`;
}

const TOKEN_PRICE_MAP = new Map<string, TokenPriceMapping>(
  TOKENS.map((token) => [
    getTokenKey(String(token.chainId), token.address),
    {
      chain: String(token.chainId),
      address: token.address.toLowerCase(),
      symbol: token.symbol,
      isStable: STABLE_SYMBOLS.has(token.symbol.toUpperCase()),
      isWrappedNative: WRAPPED_NATIVE_SYMBOLS.has(token.symbol.toUpperCase())
    }
  ])
);

export function getTokenPriceMapping(
  chainId: number,
  tokenAddress: string
): TokenPriceMapping | undefined {
  return TOKEN_PRICE_MAP.get(getTokenKey(String(chainId), tokenAddress));
}

export function isStableToken(chainId: number, tokenAddress: string): boolean {
  return getTokenPriceMapping(chainId, tokenAddress)?.isStable ?? false;
}

export function isWrappedNativeToken(
  chainId: number,
  tokenAddress: string
): boolean {
  return getTokenPriceMapping(chainId, tokenAddress)?.isWrappedNative ?? false;
}
