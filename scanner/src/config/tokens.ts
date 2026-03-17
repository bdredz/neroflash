import type { TokenConfig } from "neroflash-shared";

export const TOKENS: TokenConfig[] = [
  { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18, chainId: 8453 },
  { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, chainId: 8453 },
  { symbol: "USDbC", address: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", decimals: 6, chainId: 8453 },
  { symbol: "DAI", address: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", decimals: 18, chainId: 8453 },
  { symbol: "cbBTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8, chainId: 8453 },
  { symbol: "WETH", address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18, chainId: 42161 },
  { symbol: "USDC", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6, chainId: 42161 },
  { symbol: "USDT", address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6, chainId: 42161 },
  { symbol: "DAI", address: "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1", decimals: 18, chainId: 42161 },
  { symbol: "WETH", address: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91", decimals: 18, chainId: 324 },
  { symbol: "USDC", address: "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4", decimals: 6, chainId: 324 }
];

export function getTokensForChain(chainId: number): TokenConfig[] {
  return TOKENS.filter((token) => token.chainId === chainId);
}

export function getTokenBySymbol(chainId: number, symbol: string): TokenConfig | undefined {
  return TOKENS.find((token) => token.chainId === chainId && token.symbol === symbol);
}
