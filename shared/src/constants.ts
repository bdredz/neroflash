import 'dotenv/config';
import type { ChainConfig, DexConfig, TokenConfig } from './types';

// --- Chain Configurations ---

export const CHAINS: Record<string, ChainConfig> = {
  base: {
    name: 'base',
    chainId: 8453,
    wsRpc: process.env.ALCHEMY_BASE_WS || '',
    httpRpc: process.env.ALCHEMY_BASE_HTTP || 'https://mainnet.base.org',
    contractAddress: process.env.CONTRACT_BASE || '',
    weth: '0x4200000000000000000000000000000000000006',
    usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    blockTimeMs: 200,
    avgGasCostUsd: 0.005,
    flashLoanFeeBps: 5,
    supportsSubscriptions: true,
    priceMaxAgeMs: 1_800_000, // 30 min — covers 27 min Chainlink heartbeat
    pipelineLatencyWarnMs: 2_500, // Base Chainlink heartbeat ~1800ms — warn above 2.5s
    pipelineLatencyFailMs: 5_000, // Fail only on genuine degradation >5s
  },
  arbitrum: {
    name: 'arbitrum',
    chainId: 42161,
    wsRpc: process.env.ALCHEMY_ARB_WS || '',
    httpRpc: process.env.ALCHEMY_ARB_HTTP || 'https://arb1.arbitrum.io/rpc',
    contractAddress: process.env.CONTRACT_ARBITRUM || '',
    weth: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    blockTimeMs: 250,
    avgGasCostUsd: 0.01,
    flashLoanFeeBps: 5,
    supportsSubscriptions: true,
    priceMaxAgeMs: 1_800_000, // 30 min — covers 20 min Chainlink heartbeat
    pipelineLatencyWarnMs: 500,   // Arbitrum Chainlink updates fast — warn above 500ms
    pipelineLatencyFailMs: 2_000, // Fail above 2s
  },
  zksync: {
    name: 'zksync',
    chainId: 324,
    wsRpc: process.env.ALCHEMY_ZKSYNC_WS || '',
    httpRpc: process.env.ALCHEMY_ZKSYNC_HTTP || 'https://mainnet.era.zksync.io',
    contractAddress: process.env.CONTRACT_ZKSYNC || '',
    weth: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91',
    usdc: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4',
    blockTimeMs: 1500,
    avgGasCostUsd: 0.01,
    flashLoanFeeBps: 5,
    supportsSubscriptions: false,
    priceMaxAgeMs: 90_000_000, // 25 hours — covers 24h Chainlink heartbeat
    enabled: false, // Chain removed from active scanning/reporting
  },
};

// --- Aave V3 Pool Addresses ---

export const AAVE_POOLS: Record<string, string> = {
  base: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
  arbitrum: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  zksync: '0x78e30497A3c7527d953C6B1E3541b021A98Ac43c',
};

/** V1 zero-trust execution-grade freshness thresholds */
export const V1_QUOTE_TARGET_AGE_MS = 250;
export const V1_QUOTE_HARD_REJECT_MS = 750;
export const V1_BLOCK_DRIFT_MAX = 2;
export const V1_PIPELINE_LATENCY_WARN_MS = 500;
export const V1_PIPELINE_LATENCY_FAIL_MS = 2000;

// --- DEX Configurations ---

export const DEXES: DexConfig[] = [
  // Base
  {
    name: 'Aerodrome Slipstream',
    type: 'slipstream',
    routerAddress: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43',
    factoryAddress: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da',
    dexTypeId: 1, // V3-style single
    defaultFeeBps: 30,
    chainId: 8453,
    quoterAddress: '0x254cF9E1E6e233aa1AC962CB9B05b2cfeAaE15b0',
  },
  {
    name: 'Uniswap V3 (Base)',
    type: 'v3',
    routerAddress: '0x2626664c2603336E57B271c5C0b26F421741e481',
    factoryAddress: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD',
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 8453,
    quoterAddress: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  },
  // Arbitrum
  {
    name: 'Uniswap V3 (Arbitrum)',
    type: 'v3',
    routerAddress: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
    factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 42161,
    quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
  },
  {
    name: 'Camelot V3',
    type: 'camelot',
    routerAddress: '0x1F721E2E82F6676FCE4eA07A5958cF098D339e18',
    factoryAddress: '0x6Dd3FB9653B10e806650F107C3B5A0a6fF974F65',
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 42161,
    quoterAddress: '0xB27308f9F90D607463bb33eA1BeBb41C27CE5AB6',
  },
  // ZKsync
  {
    name: 'SyncSwap',
    type: 'syncswap',
    routerAddress: '0x2da10A1e27bF85cEdD8FFb1AbBe97e53391C0295',
    factoryAddress: '0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb',
    dexTypeId: 0, // V2-style
    defaultFeeBps: 30,
    chainId: 324,
  },
];

// --- Token Addresses ---

export const TOKENS: TokenConfig[] = [
  // Base
  { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18, chainId: 8453 },
  { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, chainId: 8453 },
  { symbol: 'USDbC', address: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', decimals: 6, chainId: 8453 },
  { symbol: 'DAI', address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18, chainId: 8453 },
  { symbol: 'cbBTC', address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', decimals: 8, chainId: 8453 },
  // Arbitrum
  { symbol: 'WETH', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18, chainId: 42161 },
  { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6, chainId: 42161 },
  { symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6, chainId: 42161 },
  { symbol: 'DAI', address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18, chainId: 42161 },
  // ZKsync
  { symbol: 'WETH', address: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91', decimals: 18, chainId: 324 },
  { symbol: 'USDC', address: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4', decimals: 6, chainId: 324 },
  { symbol: 'USDC.e', address: '0x3355df6d4c9c3035724fd0e3914de96a5a83aaf4', decimals: 6, chainId: 324 },
  { symbol: 'USDT', address: '0x493257fD37EDB34451f62EDf8D2a0C418852bA4C', decimals: 6, chainId: 324 },
  { symbol: 'WBTC', address: '0xBBeB516fb02a01611cBBE0453Fe3c580D7281011', decimals: 8, chainId: 324 },
  { symbol: 'ZK', address: '0x5A7d6b2F92C77FAD6CCaBD7EE0624E64907Eaf3E', decimals: 18, chainId: 324 },
];

// --- Helper Functions ---

export function getChainConfig(chain: string): ChainConfig {
  const config = CHAINS[chain];
  if (!config) throw new Error(`Unknown chain: ${chain}`);
  return config;
}

export function getDexesForChain(chainId: number): DexConfig[] {
  return DEXES.filter(d => d.chainId === chainId);
}

export function getTokensForChain(chainId: number): TokenConfig[] {
  return TOKENS.filter(t => t.chainId === chainId);
}

export function getTokenBySymbol(symbol: string, chainId: number): TokenConfig | undefined {
  return TOKENS.find(t => t.symbol === symbol && t.chainId === chainId);
}

/** Returns names of chains where enabled !== false. Single source of truth for active chain lists. */
export function getActiveChainNames(): string[] {
  return Object.values(CHAINS)
    .filter(c => c.enabled !== false)
    .map(c => c.name);
}

// --- Trading Parameters ---

export const MIN_PROFIT_USD = parseFloat(process.env.MIN_PROFIT_USD || '0.50');
export const MAX_FLASH_AMOUNT = parseFloat(process.env.MAX_FLASH_AMOUNT || '50000');
export const PAPER_TRADE_REPS = parseInt(process.env.PAPER_TRADE_REPS || '50', 10);
export const WIN_RATE_THRESHOLD = parseFloat(process.env.WIN_RATE_THRESHOLD || '0.08');
export const MIN_TVL_USD = parseFloat(process.env.MIN_TVL_USD || '50000');
export const DB_PATH = process.env.DB_PATH || './data/neroflash.db';

// --- Pair Lifecycle Thresholds ---

export const LIFECYCLE = {
  paperToLive: { minReps: 50, minWinRate: 0.08, minEv: 0.50 },
  liveToOptimized: { minReps: 200, minWinRate: 0.10, minEv: 1.00 },
  degradedThreshold: { maxWinRate: 0.05 },
  archivedThreshold: { maxWinRate: 0.01, daysBelow: 7 },
  recoveryThreshold: { minWinRate: 0.08 },
} as const;

// --- Flash Loan Sizing Bands ---

export const FLASH_SIZING = {
  newLive: { minUsd: 1000, maxUsd: 5000, minReps: 0 },
  established: { minUsd: 5000, maxUsd: 20000, minReps: 50 },
  optimized: { minUsd: 20000, maxUsd: 50000, minReps: 200 },
} as const;

// --- Gas Limits by Route Step Count ---
// Single source of truth for gas estimation across profitability and gas-estimator.

export function getRouteGasLimit(stepCount: number): number {
  if (stepCount <= 2) return 300_000;
  if (stepCount === 3) return 450_000;
  return 600_000;
}

// --- Contract DEX Type IDs ---

export const DEX_TYPE = {
  UNIV2: 0,
  UNIV3_SINGLE: 1,
  UNIV3_MULTI: 2,
  BALANCER: 3,
  CURVE: 4,
} as const;
