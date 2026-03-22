import "dotenv/config";
import type { ChainConfig } from "neroflash-shared";

const DEFAULT_CONTRACT_ADDRESS = "";

function getEnv(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export const CHAINS: Record<string, ChainConfig> = {
  base: {
    name: "base",
    chainId: 8453,
    wsRpc: getEnv("ALCHEMY_BASE_WS", ""),
    httpRpc: getEnv("ALCHEMY_BASE_HTTP", "https://mainnet.base.org"),
    contractAddress: getEnv("CONTRACT_BASE", DEFAULT_CONTRACT_ADDRESS),
    weth: "0x4200000000000000000000000000000000000006",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    blockTimeMs: 200,
    avgGasCostUsd: 0.005,
    flashLoanFeeBps: 5,
    supportsSubscriptions: true,
    priceMaxAgeMs: 1_800_000, // 30 min — covers 27 min Chainlink heartbeat
    pipelineLatencyWarnMs: 2_500, // Base Chainlink heartbeat ~1800ms — warn above 2.5s
    pipelineLatencyFailMs: 5_000  // Fail only on genuine degradation >5s
  },
  arbitrum: {
    name: "arbitrum",
    chainId: 42161,
    wsRpc: getEnv("ALCHEMY_ARB_WS", ""),
    httpRpc: getEnv("ALCHEMY_ARB_HTTP", "https://arb1.arbitrum.io/rpc"),
    contractAddress: getEnv("CONTRACT_ARBITRUM", DEFAULT_CONTRACT_ADDRESS),
    weth: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    blockTimeMs: 250,
    avgGasCostUsd: 0.01,
    flashLoanFeeBps: 5,
    supportsSubscriptions: true,
    priceMaxAgeMs: 1_800_000, // 30 min — covers 20 min Chainlink heartbeat
    pipelineLatencyWarnMs: 500,   // Arbitrum Chainlink updates fast — warn above 500ms
    pipelineLatencyFailMs: 2_000  // Fail above 2s
  },
  zksync: {
    name: "zksync",
    chainId: 324,
    wsRpc: getEnv("ALCHEMY_ZKSYNC_WS", ""),
    httpRpc: getEnv("ALCHEMY_ZKSYNC_HTTP", "https://mainnet.era.zksync.io"),
    contractAddress: getEnv("CONTRACT_ZKSYNC", DEFAULT_CONTRACT_ADDRESS),
    weth: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
    usdc: "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4",
    blockTimeMs: 1500,
    avgGasCostUsd: 0.01,
    flashLoanFeeBps: 5,
    supportsSubscriptions: false,
    priceMaxAgeMs: 90_000_000, // 25 hours — covers 24h Chainlink heartbeat
    enabled: false // Chain removed from active scanning/reporting
  }
};

export function getChainConfig(chain: string): ChainConfig {
  const config = CHAINS[chain];

  if (!config) {
    throw new Error(`Unsupported chain: ${chain}`);
  }

  return config;
}

export function getSupportedChains(): ChainConfig[] {
  return Object.values(CHAINS);
}
