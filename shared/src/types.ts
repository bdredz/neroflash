import type { BrainDecision, BrainRegime } from './brain-types';

// ============================================================
// NeroFlash Shared Types — Single source of truth for all agents
// ============================================================

// --- Chain & DEX Configuration ---

export interface ChainConfig {
  name: string;
  chainId: number;
  wsRpc: string;
  httpRpc: string;
  contractAddress: string;
  weth: string;
  usdc: string;
  blockTimeMs: number;
  avgGasCostUsd: number;
  flashLoanFeeBps: number;
  supportsSubscriptions: boolean;
  /** Per-chain Chainlink staleness threshold (ms). Falls back to global PRICE_MAX_AGE_MS. */
  priceMaxAgeMs?: number;
  /** Whether this chain is active for scanning, reporting, and decisions. Defaults to true. */
  enabled?: boolean;
  /** Per-chain pipeline latency WARN threshold (ms). Calibrated to chain's actual Chainlink heartbeat. */
  pipelineLatencyWarnMs?: number;
  /** Per-chain pipeline latency FAIL threshold (ms). Calibrated to chain's actual Chainlink heartbeat. */
  pipelineLatencyFailMs?: number;
}

export interface DexConfig {
  name: string;
  type: 'v2' | 'v3' | 'slipstream' | 'syncswap' | 'camelot' | 'traderjoe';
  routerAddress: string;
  factoryAddress: string;
  /** Maps to contract constants: 0=V2, 1=V3Single, 2=V3Multi, 3=Balancer, 4=Curve */
  dexTypeId: number;
  defaultFeeBps: number;
  chainId: number;
  quoterAddress?: string;
}

export interface TokenConfig {
  symbol: string;
  address: string;
  decimals: number;
  chainId: number;
}

// --- Pool State (Scanner) ---

export interface PoolState {
  poolAddress: string;
  chain: string;
  dex: string;
  dexType: 'v2' | 'v3';
  token0: string;
  token1: string;
  // V2 fields
  reserve0?: bigint;
  reserve1?: bigint;
  // V3 fields
  sqrtPriceX96?: bigint;
  tick?: number;
  liquidity?: bigint;
  feeBps: number;
  lastUpdated: number;
}

// --- Swap & Route Types (matching contract structs) ---

export interface SwapStep {
  dexType: number;
  router: string;
  tokenIn: string;
  tokenOut: string;
  fee: number;
  amountOutMin: bigint;
  extraData: string; // hex-encoded bytes
}

export interface ArbParams {
  baseToken: string;
  amountIn: bigint;
  steps: SwapStep[];
  minProfit: bigint;
  deadline: bigint;
  useFlashLoan: boolean;
  revertOnFailure: boolean;
}

export type RouteType = 'direct' | 'triangular' | 'cross-dex-type' | 'stablecoin-micro';
export type RouteSource = 'onchain_direct' | 'triangular' | 'oracle_staleness';
export type QuoteProvenance = 'heuristic' | 'native';

export interface NativeQuote {
  amountIn: bigint;
  amountOutQuoted: bigint;
  quoteSource: string;         // e.g. 'uniswap_v3_quoter', 'aerodrome_cl_quoter', 'camelot_algebra_quoter'
  quoteLatencyMs: number;
  quoteBlock: bigint;
  quoterAddress: string;
  poolAddress?: string;
}

export interface Route {
  type: RouteType;
  source: RouteSource;
  steps: SwapStep[];
  inputToken: string;
  inputAmount: bigint;
  expectedOutput: bigint;
  expectedProfit: bigint;
  pairKey: string;
  poolAddresses: string[];
  tokenPath: string[];
  pairId?: number;
  quoteProvenance: QuoteProvenance;
  nativeQuotes?: NativeQuote[];  // One per step, populated when provenance = 'native'
  selectedSizeBandUsd?: number;  // Which size band was selected
}

// --- Trade (DB row) ---

export interface Trade {
  id?: number;
  chain: string;
  timestamp: number;
  pairId: number;
  routeType: RouteType;
  routeSource?: RouteSource;
  fingerprint?: string;
  brainScore?: number;
  brainConfidence?: number;
  brainDecision?: BrainDecision;
  brainRegime?: BrainRegime;
  routeDecisionId?: number;
  brainPolicyVersion?: string;
  flashAmount: string; // stored as string for bigint serialization
  expectedPnl: number;
  actualPnl: number;
  gasCost: number;
  flashFee: number;
  txHash: string;
  status: 'success' | 'reverted' | 'failed' | 'paper' | 'paper_reverted' | 'paper_archived';
  detectionMs: number;
  executionMs: number;
  blockNumber: number;
  revertReasonCode?: string;
  revertReasonSelector?: string;
  revertReasonText?: string;
  failedStepIndex?: number;
  failedAtStage?: string;
  selectedSizeBandUsd?: number;
  quoteProvenance?: string;    // 'heuristic' | 'native'
  quoteAgeMs?: number;         // Age of quote at simulation time
  quoteBlock?: number;         // Block number when quote was obtained
  heuristicExpectedPnl?: number;
  quotedExpectedPnl?: number;
  simulatedExecutablePnl?: number;
  realizedPnl?: number;
  gasCostEstimated?: number;
  gasCostRealized?: number;
  flashFeeEstimated?: number;
  flashFeeRealized?: number;
}

// --- Pair Lifecycle ---

export type PairStatus = 'discovered' | 'paper' | 'live' | 'optimized' | 'degraded' | 'archived';

export interface Pair {
  id?: number;
  chain: string;
  dexA: string;
  dexB: string;
  tokenIn: string;
  tokenOut: string;
  poolAAddr: string;
  poolBAddr: string;
  status: PairStatus;
  tvlUsd: number;
  winRate48h: number;
  ev48h: number;
  totalReps: number;
  liveReps: number;
  flashSize: number;
  lastTrade: number | null;
  createdAt: number;
  promotedAt: number | null;
  archivedAt: number | null;
}

// --- Agent Decisions ---

export interface AgentDecision {
  id?: number;
  timestamp: number;
  decision: string;
  pairId: number | null;
  chain: string;
  reasoning: string; // JSON string of KPI snapshot
  oldValue: string;
  newValue: string;
}

// --- Daily Summary ---

export interface DailySummary {
  date: string; // YYYY-MM-DD
  totalWins: number;
  totalAttempts: number;
  grossProfit: number;
  gasSpent: number;
  flashFees: number;
  netProfit: number;
  activePairs: number;
  pairsPromoted: number;
  pairsArchived: number;
}

// --- KPI Types ---

export interface PairKPIs {
  pairId: number;
  winRate48h: number;
  expectedValue48h: number;
  avgProfitPerWin: number;
  avgGasCost: number;
  totalReps: number;
  liveReps: number;
}

export interface ChainKPIs {
  chain: string;
  winsPerDay7d: number;
  avgProfit7d: number;
  performanceScore: number;
  gasEfficiency: number;
}

export interface SystemKPIs {
  dailyNetPnl: number;
  hourlyThroughput: number;
  activePairs: number;
  conversionRate30d: number;
  consecutiveNegDays: number;
}

// --- Operations Agent Types ---

export interface Anomaly {
  type: 'pnl-streak' | 'gas-spike' | 'zscore-deviation';
  severity: 'warning' | 'critical';
  chain: string;
  details: string;
  detectedAt: number;
}

export interface ChainAllocation {
  chain: string;
  priority: number; // 0-1
  maxConcurrentPairs: number;
}

export interface SystemState {
  key: string;
  value: string;
}

// --- Incident Tracking ---

export interface Incident {
  id: number;
  timestamp: number;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  category: string;
  chain: string | null;
  summary: string;
  detailsJson: string;
  autoAction: string | null;
  status: 'open' | 'auto_resolved' | 'manually_resolved';
  resolvedAt: number | null;
  resolutionNote: string | null;
}

// --- Telegram Log ---

export type TelegramLogCategory = 'incident' | 'lifecycle' | 'health' | 'command';

export interface TelegramLogEntry {
  id: number;
  timestamp: number;
  category: TelegramLogCategory;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  message: string;
  chain: string | null;
  incidentId: number | null;
}

// --- Notification Types ---

export interface Notification {
  type: 'alert' | 'approval' | 'summary' | 'anomaly';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  timestamp: number;
  requiresApproval: boolean;
  data?: Record<string, unknown>;
}

// --- Gas Estimation ---

export interface GasEstimate {
  gasPriceWei: bigint;
  gasLimit: number;
  gasCostUsd: number;
  latencyMs: number;
  source: 'rpc' | 'fallback';
}

// --- Profitability ---

export interface ProfitabilityResult {
  grossProfit: bigint;
  flashFee: bigint;
  gasCostWei: bigint;
  netProfitUsd: number;
  profitable: boolean;
}
