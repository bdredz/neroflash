# NeroFlash Phase 2: Scaling to 40 Wins/Day

## Technical Specification v1.0 | Nero AI Consulting LLC | March 2026

---

## Prerequisites

Phase 2 begins ONLY when all of the following are true:
- Phase 1 system is live on all 3 chains (Base, Arbitrum, ZKsync)
- Sustained 15+ wins/day for 7 consecutive days
- Operations Agent running autonomously with stable KPIs
- At least 100 live pairs across all chains
- Data confirms which gap is the primary ceiling (see Section 6 for decision framework)

Phase 2 does NOT require any smart contract changes. All work is scanner-side and agent-side.

---

# 1. Overview

Phase 1 caps at approximately 20-25 wins/day due to three architectural ceilings:

| Ceiling | Impact | Wins Unlocked |
|---------|--------|---------------|
| No CEX price reference signal | Missing stale-pool opportunities | +8-12 wins/day |
| Single-tick V3 simulation | Inaccurate large-swap profit estimates | +3-5 wins/day (via improved win rate) |
| No cross-rollup coordination | Missing cross-chain price discrepancies | +5-8 wins/day |

Combined, these additions push the system from 20-25 to 35-45 wins/day — crossing the 40-win target.

---

# 2. DEX-CEX Price Feed Integration

## 2.1 Concept

Centralized exchanges (Binance, Coinbase) reflect global price discovery faster than L2 DEX pools. When ETH drops 0.3% on Binance, Aerodrome pools on Base may take 2-10 seconds to reflect the new price. During that window, the pool is "stale" — it is offering a price that no longer matches reality. A bot that detects this staleness can arb the pool before other participants update it.

This is NOT trading on the CEX. The CEX feed is a signal only. All execution remains on-chain via flash loans on L2 DEXs.

## 2.2 Architecture

```
                    ┌─────────────────────┐
                    │   CEX Price Feed     │
                    │  Binance WebSocket   │
                    │  Coinbase WebSocket  │
                    └──────────┬──────────┘
                               │ real-time price updates
                               ▼
                    ┌─────────────────────┐
                    │  Staleness Detector  │
                    │  (new scanner module)│
                    │  Compares CEX price  │
                    │  vs each L2 pool     │
                    └──────────┬──────────┘
                               │ stale pool detected
                               ▼
                    ┌─────────────────────┐
                    │  Existing Route      │
                    │  Finder + TX Builder │
                    │  (unchanged)         │
                    └─────────────────────┘
```

## 2.3 New Files

```
scanner/src/
  feeds/
    cex-connector.ts         # WebSocket connections to CEX APIs
    price-aggregator.ts      # Normalized price feed across exchanges
    staleness-detector.ts    # Compares CEX price vs on-chain pool price
```

## 2.4 CEX Connector (feeds/cex-connector.ts)

Connect to public WebSocket feeds (no API key required for market data):

### Binance
```
Endpoint: wss://stream.binance.com:9443/ws
Subscription: {"method": "SUBSCRIBE", "params": ["ethusdt@trade", "btcusdt@trade", ...]}
Event: {"e": "trade", "s": "ETHUSDT", "p": "2062.50", "T": 1710000000000}
```

### Coinbase
```
Endpoint: wss://ws-feed.exchange.coinbase.com
Subscription: {"type": "subscribe", "channels": [{"name": "ticker", "product_ids": ["ETH-USD", "BTC-USD"]}]}
Event: {"type": "ticker", "product_id": "ETH-USD", "price": "2062.50", "time": "2026-03-17T..."}
```

### Implementation Requirements
- Maintain last trade price + timestamp for each symbol
- Reconnect with exponential backoff on disconnect (same pattern as pool monitor)
- Normalize all prices to a common format:
```typescript
interface CexPrice {
  symbol: string;         // Normalized: "ETH/USD", "BTC/USD"
  price: number;
  timestamp: number;      // Unix ms
  source: 'binance' | 'coinbase';
}
```
- Aggregate across exchanges: use the most recent price from any source
- Emit events on each price update for staleness detector to consume

### Supported Pairs (Initial)
Map CEX symbols to on-chain tokens per chain:

| CEX Symbol | Base Token | Arb Token | ZKsync Token |
|-----------|-----------|-----------|-------------|
| ETH/USD | WETH/USDC | WETH/USDC | WETH/USDC |
| BTC/USD | cbBTC/USDC | WBTC/USDC | — |
| ETH/BTC | WETH/cbBTC | WETH/WBTC | — |

Expand as more cbXXX tokens launch on Base.

## 2.5 Price Aggregator (feeds/price-aggregator.ts)

```typescript
interface AggregatedPrice {
  pair: string;           // "ETH/USD"
  price: number;          // Best (most recent) price across all sources
  timestamp: number;
  sources: CexPrice[];    // All source prices for transparency
  confidence: 'high' | 'medium' | 'low';  // high = multiple sources agree within 0.05%
}

class PriceAggregator {
  // Update from any CEX source
  onCexPrice(price: CexPrice): void;

  // Get current best price for a pair
  getPrice(pair: string): AggregatedPrice | null;

  // Get all tracked pairs
  getAllPrices(): AggregatedPrice[];

  // Check if price data is fresh (< 5 seconds old)
  isFresh(pair: string): boolean;
}
```

### Staleness Rules
- Price data older than 5 seconds is considered stale and not used for comparison
- If only one source is available, confidence = 'medium'
- If sources disagree by more than 0.1%, confidence = 'low' — do not use for arb signal

## 2.6 Staleness Detector (feeds/staleness-detector.ts)

This is the core logic. On every CEX price update AND every on-chain pool update, compare:

```typescript
interface StalenessSignal {
  pool: PoolState;
  chain: string;
  cexPrice: number;
  poolPrice: number;
  divergencePct: number;     // Absolute percentage difference
  direction: 'pool_high' | 'pool_low';  // Pool is above or below CEX
  estimatedProfit: number;   // After fees and gas
  confidence: 'high' | 'medium';
  detectedAt: number;
}

class StalenessDetector {
  // Called on every CEX price update
  onCexPriceUpdate(price: AggregatedPrice): StalenessSignal[];

  // Called on every pool state update (existing pool monitor emits this)
  onPoolUpdate(pool: PoolState): StalenessSignal | null;

  // Configure minimum divergence threshold
  setMinDivergence(pct: number): void;  // Default: 0.15% (15 bps)
}
```

### Detection Logic

```
1. Get CEX price for the relevant pair (ETH/USD for WETH/USDC pools)
2. Get on-chain pool price from price registry
3. Compute divergence: abs(cexPrice - poolPrice) / cexPrice * 100
4. If divergence > MIN_DIVERGENCE_PCT (default 0.15%):
   a. Determine direction (is pool overpriced or underpriced vs CEX?)
   b. Simulate the corrective trade on the stale pool:
      - If pool_high: sell the overpriced token into the pool
      - If pool_low: buy the underpriced token from the pool
   c. Calculate net profit after flash loan fee + gas
   d. If profitable, emit StalenessSignal to the route finder
5. Route finder treats StalenessSignal as a single-pool direct route
   (no second DEX needed — the CEX price IS the reference)
```

### Important: This is a Single-Pool Arb

Unlike Phase 1 direct routes (buy on DEX A, sell on DEX B), CEX-referenced arb trades against a single stale pool. The trade is:

1. Flash loan the base token (e.g., USDC)
2. Swap into the mispriced token on the stale pool (buy cheap WETH)
3. Swap back on a different, correctly-priced pool (sell WETH at fair price)
4. Repay flash loan + fee, keep profit

So the execution still uses 2 swap steps — but the opportunity detection comes from the CEX feed, not from comparing two on-chain pools. This means the existing contract and TX builder work unchanged. The staleness detector simply creates Route objects that feed into the existing pipeline.

### Minimum Divergence Thresholds

| Chain | Min Divergence | Reasoning |
|-------|---------------|-----------|
| Base | 0.12% (12 bps) | Low gas, fast blocks — can capture smaller spreads |
| Arbitrum | 0.15% (15 bps) | Slightly higher gas |
| ZKsync | 0.20% (20 bps) | Higher gas, slower blocks |

These are starting values. The Operations Agent should auto-tune based on observed profitability (same parameter optimizer from Phase 1, extended with a new parameter).

## 2.7 Integration with Existing Scanner

The staleness detector plugs into the existing scanner with minimal changes:

```typescript
// In scanner/src/index.ts — add after existing pool monitor setup:

const cexConnector = new CexConnector();
const priceAggregator = new PriceAggregator();
const stalenessDetector = new StalenessDetector(priceRegistry, priceAggregator);

// CEX feed -> aggregator -> staleness detector
cexConnector.on('price', (price) => {
  priceAggregator.onCexPrice(price);
  const signals = stalenessDetector.onCexPriceUpdate(priceAggregator.getPrice(price.symbol));
  signals.forEach(signal => routeFinder.evaluateStalenessSignal(signal));
});

// Existing pool monitor also triggers staleness check
poolMonitor.on('update', (pool) => {
  priceRegistry.updatePool(pool);
  // Existing route evaluation (Phase 1)
  routeFinder.evaluateRoutes(pool);
  // NEW: staleness check against CEX price
  const signal = stalenessDetector.onPoolUpdate(pool);
  if (signal) routeFinder.evaluateStalenessSignal(signal);
});
```

The route finder needs one new method:
```typescript
// In route-finder.ts — add:
evaluateStalenessSignal(signal: StalenessSignal): Route | null {
  // Find the best "fair price" pool for the second leg
  // (the pool that IS correctly priced, where we unwind the position)
  // Simulate both legs, calculate net profit
  // Return Route if profitable, null otherwise
}
```

## 2.8 Security Considerations

- CEX feeds are read-only market data. No API keys with trading permissions.
- Never store CEX credentials. Public WebSocket feeds require no auth.
- The staleness detector can be manipulated if a CEX feed is spoofed. Mitigation: require 'high' confidence (multiple sources agreeing) for trades above $10K flash loan size.
- Rate limit: Binance allows 5 WebSocket connections with 1024 subscriptions total. Coinbase has similar limits. Stay well within bounds.

## 2.9 KPI Extensions

Add to Operations Agent:
```typescript
// New KPIs for CEX-referenced arb
interface CexArbKPIs {
  cexArbWinsPerDay: number;
  cexArbAvgProfit: number;
  avgStalenessWindowMs: number;  // How long stale opportunities persist
  falsePositiveRate: number;     // Signals that looked profitable but weren't
  cexFeedLatencyMs: number;      // Latency of CEX WebSocket feed
}
```

## 2.10 Expected Impact

Conservative estimate: +8-12 wins/day. CEX-referenced arb has historically been the highest-frequency opportunity type on L2s because CEX prices move continuously while L2 pools update only on swaps. During volatile periods (news events, liquidation cascades), this can spike to 20+ wins/hour.

---

# 3. Multi-Tick V3 Swap Simulation

## 3.1 Problem

Phase 1 simulates V3 swaps within a single tick range. This is accurate for small swaps that don't cross tick boundaries. For larger flash loan amounts ($20K+), the swap may cross multiple ticks, and the single-tick simulation overestimates output — leading to either:
- False positives (estimated profitable, actually not) → wasted gas on reverts
- Undersized trades (conservative flash loan to stay within one tick) → leaving profit on the table

## 3.2 Solution: Full Tick-Walking Simulator

Replace the single-tick approximation with a complete implementation of the Uniswap V3 swap math.

### New File
```
scanner/src/core/
  swap-simulator-v3.ts     # Full multi-tick V3 simulation (replaces V3 portion of swap-simulator.ts)
```

### Algorithm

```
function simulateV3SwapMultiTick(
  pool: V3PoolState,
  amountIn: bigint,
  zeroForOne: boolean
): { amountOut: bigint; gasEstimate: number; ticksCrossed: number } {

  let amountRemaining = amountIn
  let amountOut = 0n
  let currentSqrtPrice = pool.sqrtPriceX96
  let currentTick = pool.tick
  let currentLiquidity = pool.liquidity
  let ticksCrossed = 0

  while (amountRemaining > 0n) {
    // 1. Determine the next initialized tick in the swap direction
    let nextTick = getNextInitializedTick(pool, currentTick, zeroForOne)

    // 2. Compute the sqrtPrice at that next tick boundary
    let sqrtPriceTarget = tickToSqrtPrice(nextTick)

    // 3. Compute how much input is needed to reach the tick boundary
    //    and how much output that generates within this tick range
    let { amountInStep, amountOutStep, sqrtPriceNext } = computeSwapStep(
      currentSqrtPrice,
      sqrtPriceTarget,
      currentLiquidity,
      amountRemaining,
      pool.feeBps
    )

    // 4. Deduct input consumed, accumulate output
    amountRemaining -= amountInStep
    amountOut += amountOutStep
    currentSqrtPrice = sqrtPriceNext

    // 5. If we reached the tick boundary, cross it
    if (sqrtPriceNext === sqrtPriceTarget) {
      // Update liquidity based on the tick's liquidityNet
      currentLiquidity += getTickLiquidityNet(pool, nextTick, zeroForOne)
      currentTick = zeroForOne ? nextTick - 1 : nextTick
      ticksCrossed++

      // Safety: cap at 10 tick crossings for gas estimation
      if (ticksCrossed > 10) break
    }
  }

  // Gas estimate: base 150K + 20K per tick crossed
  let gasEstimate = 150000 + ticksCrossed * 20000

  return { amountOut, gasEstimate, ticksCrossed }
}
```

### Key Math Functions

```typescript
// Convert tick to sqrtPriceX96
function tickToSqrtPrice(tick: number): bigint {
  // sqrtPrice = 1.0001^(tick/2) * 2^96
  // Use lookup table or iterative computation for precision
}

// Compute swap within a single tick range
function computeSwapStep(
  sqrtPriceCurrent: bigint,
  sqrtPriceTarget: bigint,
  liquidity: bigint,
  amountRemaining: bigint,
  feeBps: number
): { amountInStep: bigint; amountOutStep: bigint; sqrtPriceNext: bigint } {
  // Apply fee to input
  let amountInAfterFee = amountRemaining * BigInt(10000 - feeBps) / 10000n

  // Compute max input to reach target price
  // For zeroForOne: amountIn = liquidity * (sqrtPriceCurrent - sqrtPriceTarget) / (sqrtPriceCurrent * sqrtPriceTarget / 2^96)
  // For oneForZero: amountIn = liquidity * (sqrtPriceTarget - sqrtPriceCurrent) / 2^96

  // If amountInAfterFee < maxInput, we don't reach the boundary
  // Compute actual new sqrtPrice from the partial fill

  // Compute output from the price change
  // For zeroForOne: amountOut = liquidity * (sqrtPriceCurrent - sqrtPriceNext) / 2^96
  // For oneForZero: amountOut = liquidity * 2^96 * (1/sqrtPriceNext - 1/sqrtPriceCurrent)
}
```

### Tick Data Requirements

The simulator needs initialized tick data from the pool. This requires:

```typescript
interface V3PoolState extends PoolState {
  // Existing
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  // NEW for Phase 2
  tickSpacing: number;
  initializedTicks: Map<number, { liquidityNet: bigint }>;  // Sparse map of initialized ticks
}
```

**Populating tick data:** On scanner startup and periodically (every 5 minutes), fetch the tick bitmap and initialized tick data for actively monitored V3 pools. This is an RPC call to the pool's `ticks(int24)` function for each initialized tick near the current price range.

**Performance:** Only cache ticks within +/- 500 ticks of current price. This covers >99% of swaps without excessive memory.

## 3.3 Integration

Replace the V3 branch in the existing swap-simulator.ts:
```typescript
// Before (Phase 1):
if (pool.type === 'v3') return simulateV3SwapSingleTick(pool, amountIn, zeroForOne);

// After (Phase 2):
if (pool.type === 'v3') return simulateV3SwapMultiTick(pool, amountIn, zeroForOne);
```

The Route Finder and TX Builder consume the same output interface — no changes needed downstream.

## 3.4 Gas Estimation Improvement

Multi-tick simulation produces a more accurate gas estimate (base + per-tick-crossing cost). Feed this into the profitability calculator:
```typescript
// Phase 1: static estimate
gasEstimate = 300000  // for 2-hop

// Phase 2: dynamic from simulation
gasEstimate = simulationResult.gasEstimate  // 150K base + 20K per tick crossed
```

## 3.5 Expected Impact

+3-5 wins/day through two mechanisms:
1. Fewer false positives on large trades (higher win rate)
2. Confidence to use larger flash loan amounts on V3 pools (more profit per win)
3. Accurate gas estimation reduces over/under-bidding

---

# 4. Cross-Rollup Arbitrage Coordination

## 4.1 Concept

The same token (e.g., WETH/USDC) can trade at different prices on Base vs Arbitrum vs ZKsync simultaneously. Research shows cross-rollup opportunities persist for 10-20 blocks on average and account for roughly 40 basis points of trading volume — more than within-rollup DEX-CEX arb on some pairs.

Phase 1 scanners operate independently per chain. Phase 2 adds a coordination layer that lets scanners on different chains see each other's prices and detect cross-rollup divergence.

## 4.2 Architecture: Shared Price Bus

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│Base Scanner  │     │Arb Scanner   │     │ZKsync Scanner│
│  pool-monitor│     │  pool-monitor│     │  pool-monitor│
└──────┬──────┘     └──────┬───────┘     └──────┬───────┘
       │                   │                     │
       │  publish prices   │   publish prices    │
       ▼                   ▼                     ▼
┌──────────────────────────────────────────────────────┐
│                  PRICE BUS (Redis)                     │
│  Key: "price:{chain}:{pair}"                          │
│  Value: { price, sqrtPriceX96, timestamp, poolAddr }  │
│  TTL: 30 seconds (auto-expire stale data)             │
└──────────────────────┬───────────────────────────────┘
                       │
                       │ subscribe to all chain prices
                       ▼
┌──────────────────────────────────────────────────────┐
│           CROSS-ROLLUP DETECTOR (new process)         │
│  Compares same pair across chains                     │
│  Emits signals to the scanner on the profitable chain │
└──────────────────────────────────────────────────────┘
```

## 4.3 Why Redis

SQLite is too slow for real-time cross-process price sharing at the frequency needed (hundreds of updates per second). Redis provides:
- Sub-millisecond pub/sub between processes
- TTL-based auto-expiry (stale prices vanish automatically)
- Minimal infra overhead ($0 if running on the same VPS, or $5/mo for a managed instance)

### New Dependency
```json
"ioredis": "^5.x"
```

## 4.4 New Files

```
scanner/src/
  crosschain/
    price-publisher.ts       # Publishes local pool prices to Redis
    price-subscriber.ts      # Subscribes to prices from other chains
    crossrollup-detector.ts  # Detects cross-chain price divergence
```

Optionally as a standalone process:
```
crosschain/
  index.ts                   # Standalone cross-rollup detector process
  detector.ts                # Core detection logic
```

## 4.5 Price Publisher (crosschain/price-publisher.ts)

Each scanner instance publishes its pool prices to Redis on every update:

```typescript
class PricePublisher {
  constructor(private redis: Redis, private chain: string) {}

  async publishPoolPrice(pool: PoolState): Promise<void> {
    const pair = normalizePair(pool.token0, pool.token1);  // e.g., "WETH/USDC"
    const key = `price:${this.chain}:${pair}`;
    const value = JSON.stringify({
      chain: this.chain,
      pair,
      price: computeSpotPrice(pool),
      sqrtPriceX96: pool.sqrtPriceX96?.toString(),
      reserve0: pool.reserve0?.toString(),
      reserve1: pool.reserve1?.toString(),
      poolAddress: pool.poolAddress,
      dex: pool.dex,
      timestamp: Date.now(),
    });
    await this.redis.set(key, value, 'EX', 30);  // 30s TTL
    await this.redis.publish(`prices:${pair}`, value);
  }
}
```

### Pair Normalization

Critical: token addresses differ across chains (Base WETH !== Arbitrum WETH). The publisher must normalize pairs to a canonical form:
```typescript
function normalizePair(token0: string, token1: string): string {
  // Map chain-specific addresses to canonical names
  // e.g., 0x4200...0006 on Base -> "WETH"
  //        0x82aF49...Bab1 on Arb -> "WETH"
  // Return: "WETH/USDC" regardless of chain
}
```

Use the token address mappings from shared/constants.ts.

## 4.6 Cross-Rollup Detector (crosschain/crossrollup-detector.ts)

```typescript
interface CrossRollupSignal {
  pair: string;                    // "WETH/USDC"
  cheapChain: string;              // Chain where price is lower
  expensiveChain: string;          // Chain where price is higher
  cheapPool: CrossChainPoolPrice;
  expensivePool: CrossChainPoolPrice;
  divergencePct: number;
  estimatedProfit: number;
  detectedAt: number;
}

class CrossRollupDetector {
  constructor(private redis: Redis) {}

  // Subscribe to all price updates
  async start(): Promise<void> {
    const subscriber = this.redis.duplicate();
    await subscriber.psubscribe('prices:*');
    subscriber.on('pmessage', (pattern, channel, message) => {
      const price = JSON.parse(message);
      this.onPriceUpdate(price);
    });
  }

  private async onPriceUpdate(update: CrossChainPoolPrice): void {
    const pair = update.pair;
    // Get prices for the same pair on all other chains
    const allPrices = await this.getAllChainPrices(pair);
    if (allPrices.length < 2) return;

    // Find min and max price across chains
    const sorted = allPrices.sort((a, b) => a.price - b.price);
    const cheapest = sorted[0];
    const most_expensive = sorted[sorted.length - 1];

    const divergence = (most_expensive.price - cheapest.price) / cheapest.price;

    if (divergence > MIN_CROSS_ROLLUP_DIVERGENCE) {
      const signal: CrossRollupSignal = {
        pair,
        cheapChain: cheapest.chain,
        expensiveChain: most_expensive.chain,
        cheapPool: cheapest,
        expensivePool: most_expensive,
        divergencePct: divergence * 100,
        estimatedProfit: this.estimateProfit(cheapest, most_expensive),
        detectedAt: Date.now(),
      };
      this.emitSignal(signal);
    }
  }

  private async getAllChainPrices(pair: string): Promise<CrossChainPoolPrice[]> {
    const keys = await this.redis.keys(`price:*:${pair}`);
    const prices = await Promise.all(keys.map(k => this.redis.get(k)));
    return prices.filter(Boolean).map(p => JSON.parse(p!));
  }
}
```

## 4.7 Execution Model

Cross-rollup arb is fundamentally different from within-chain arb. You cannot atomically execute on two chains in one transaction. Two execution strategies:

### Strategy A: Single-Chain Correction (Recommended for Phase 2)

Don't trade on both chains. Instead, use the cross-rollup signal as a DIRECTIONAL indicator, similar to the CEX feed:

1. Detect: WETH is $2060 on Base, $2065 on Arbitrum (Arb is stale-high)
2. On Arbitrum: flash loan WETH, sell into the overpriced pool for USDC, buy WETH back on a correctly-priced Arb pool
3. This is a standard within-chain arb — the cross-rollup signal just told you WHICH pool is stale

This works within the existing contract and TX builder. The cross-rollup detector simply generates Route objects that are submitted to the scanner on the chain where the stale pool lives.

```typescript
// Cross-rollup detector emits to the appropriate chain's scanner:
emitSignal(signal: CrossRollupSignal): void {
  // The expensive chain has the stale pool — arb opportunity is THERE
  // Publish to Redis channel that the expensive chain's scanner listens to
  this.redis.publish(
    `crossrollup:${signal.expensiveChain}`,
    JSON.stringify(signal)
  );
}
```

The scanner on the receiving chain picks up the signal and evaluates it as a route:
```typescript
// In scanner's index.ts for each chain:
redis.subscribe(`crossrollup:${chainConfig.name}`);
redis.on('message', (channel, message) => {
  if (channel === `crossrollup:${chainConfig.name}`) {
    const signal = JSON.parse(message);
    routeFinder.evaluateCrossRollupSignal(signal);
  }
});
```

### Strategy B: Dual-Chain Execution (Future Phase 3)

Actual cross-chain arb: buy on the cheap chain, bridge, sell on the expensive chain. This requires:
- Bridge integration (Across Protocol, Stargate)
- Non-atomic execution (bridge takes 30-60 seconds)
- Price risk during bridge transit
- Significantly more complex risk management

**Defer Strategy B to Phase 3.** Strategy A captures 80% of the value with zero additional contract changes or bridging risk.

## 4.8 Minimum Divergence Thresholds

Cross-rollup divergence must be higher than within-chain thresholds because:
- Signal latency between chains adds execution risk
- Pool on the "stale" chain may have already been arbed by a local bot

| Pair Type | Min Divergence |
|-----------|---------------|
| Major pairs (WETH/USDC) | 0.20% (20 bps) |
| Secondary pairs (cbBTC/WETH) | 0.30% (30 bps) |
| Long-tail pairs | 0.50% (50 bps) |

Operations Agent auto-tunes based on cross-rollup signal win rate.

## 4.9 Infrastructure Addition

Redis is the only new infrastructure dependency.

| Option | Setup | Cost |
|--------|-------|------|
| Local Redis on VPS #1 | `apt install redis-server` | $0 (uses VPS memory) |
| Managed Redis (Upstash) | Serverless, free tier 10K commands/day | $0-$10/mo |
| Managed Redis (Redis Cloud) | 30MB free tier | $0 |

Recommendation: Start with local Redis on VPS #1. If VPS #2 (running Arb+ZKsync scanners) is a separate machine, use Upstash for cross-VPS pub/sub.

## 4.10 KPI Extensions

```typescript
interface CrossRollupKPIs {
  crossRollupSignalsPerDay: number;
  crossRollupWinsPerDay: number;
  crossRollupWinRate: number;
  avgCrossRollupDivergencePct: number;
  avgCrossRollupProfitUsd: number;
  avgSignalToExecutionMs: number;
}
```

## 4.11 Expected Impact

+5-8 wins/day. Cross-rollup opportunities are less frequent than within-chain arb but tend to be higher-value (larger divergence = more profit per trade). Research shows these opportunities persist for 10-20 blocks (20-40 seconds on Base/Optimism), giving ample execution time.

---

# 5. Operations Agent Phase 2 Extensions

## 5.1 New Parameters to Optimize

The Operations Agent's parameter optimizer gains three new parameters:

```typescript
// Add to parameter-optimizer.ts
interface Phase2Parameters {
  minCexDivergencePct: number;        // Per-chain threshold for CEX-ref arb
  minCrossRollupDivergencePct: number; // Per-pair-type threshold
  cexArbMaxFlashAmount: number;        // May differ from within-chain max
  crossRollupMaxFlashAmount: number;
  v3SimulationMaxTicks: number;        // Cap on tick crossings (default 10)
}
```

## 5.2 New KPI Dashboard Categories

The daily Telegram summary should add:

```
📊 Daily Summary - March 25, 2026

Within-Chain Arb: 18 wins | $62.40 profit
CEX-Referenced Arb: 11 wins | $48.20 profit
Cross-Rollup Arb: 6 wins | $31.50 profit
─────────────────────────────
Total: 35 wins | $142.10 net profit

Gas spent: $0.38 | Flash fees: $4.21
Win rate: 14.2% | Attempts: 246
```

## 5.3 Alert on CEX Feed Degradation

New anomaly type:
```typescript
// In anomaly-detector.ts, add:
checkCexFeedHealth(): Anomaly | null {
  // If no CEX price updates for > 30 seconds on any tracked pair:
  // severity: 'warning'
  // action: 'alert' (don't pause — within-chain arb still works)
}
```

---

# 6. Decision Framework: When to Build What

Do NOT build all three Phase 2 features simultaneously. Use Phase 1 data to determine priority:

## 6.1 Signals That Indicate CEX-Ref Arb Should Be Built First

- Phase 1 win rate is high (>15%) but win count is plateauing despite adding pairs
- Most wins come from volatile periods (market moves) rather than steady-state pool divergence
- Your pools on Base are frequently being arbed by other bots faster than you (someone is using CEX signals)

## 6.2 Signals That Indicate Multi-Tick V3 Sim Should Be Built First

- Win rate is low (<10%) despite many attempts
- Many reverts on larger flash loan sizes ($10K+)
- Significant gap between expected_pnl and actual_pnl in the trades table
- Most wins are on V2 pools, few on V3 pools

## 6.3 Signals That Indicate Cross-Rollup Should Be Built First

- One chain consistently outperforms others (suggests prices on other chains lag)
- You observe the same token at meaningfully different prices when manually spot-checking across chains
- Within-chain opportunities are thinning on all chains (market efficiency is improving)

## 6.4 Default Priority Order

If data is ambiguous:
1. CEX-Ref Arb (highest win-count impact, no infra additions beyond WebSocket feeds)
2. Multi-Tick V3 Sim (improves existing trade quality, scanner-only change)
3. Cross-Rollup (requires Redis, most architectural complexity)

---

# 7. Phase 2 Agent Assignments

## Agent B (Codex) Scope
- feeds/cex-connector.ts, feeds/price-aggregator.ts, feeds/staleness-detector.ts
- core/swap-simulator-v3.ts (multi-tick replacement)
- crosschain/price-publisher.ts, crosschain/price-subscriber.ts
- Integration of all new signal types into route-finder.ts

## Agent C (Gemini) Scope
- New KPI types (CexArbKPIs, CrossRollupKPIs)
- Parameter optimizer extensions for new thresholds
- Anomaly detector: CEX feed health check
- Telegram summary format update

## Agent D (Sonnet) Scope
- New shared types for CexPrice, AggregatedPrice, StalenessSignal, CrossRollupSignal, CrossChainPoolPrice
- Redis connection helper in shared
- PM2 config update for cross-rollup detector process (if standalone)
- .env additions for Redis URL

## Agent A (Codex)
No contract changes required for Phase 2. Agent A is free for other work or can assist Agent B on the V3 multi-tick implementation (Solidity-level understanding of Uniswap V3 math is relevant).

---

# 8. Timeline Estimate

Assuming Phase 1 is stable at 15-20 wins/day:

| Week | Build | Target |
|------|-------|--------|
| P2 Week 1 | CEX feed integration + staleness detector | +5-8 wins (25-28 total) |
| P2 Week 2 | Multi-tick V3 simulation | +3-5 wins via improved win rate (28-33 total) |
| P2 Week 3 | Redis + cross-rollup detector | +5-8 wins (33-41 total) |
| P2 Week 4 | Optimization, threshold tuning, agent parameter extensions | Stabilize at 40+ |

Total Phase 2 development: ~4 weeks from Phase 1 stability milestone.

---

END OF PHASE 2 SPECIFICATION
Nero AI Consulting LLC — All Rights Reserved
