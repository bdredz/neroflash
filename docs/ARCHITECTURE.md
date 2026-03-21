# NeroFlash Architecture

> Codebase map for agents. Describes what each module does, where to find it, and how data flows.
> Updated: 2026-03-20

---

## System Overview

NeroFlash is an autonomous flash-loan arbitrage engine on Ethereum L2s. It detects price discrepancies across DEXes, borrows via Aave V3 flash loans, executes swaps, and captures the spread. If unprofitable, the transaction reverts atomically.

**Current mode:** Paper trading (all scanners run with `--paper`)

## Module Map

```
neroflash/
  scanner/          Per-chain arbitrage scanner (one PM2 process per chain)
  agent/            Operations agent (Telegram bot, health monitoring, pair lifecycle)
  shared/           Database layer, types, constants, pricing, mappers
  contracts/        Solidity smart contract (FlashArbExecutor)
  scripts/          Seeding, migration, and utility scripts
  infra/            PM2 config, deploy script
```

### scanner/

| File | Responsibility |
|------|---------------|
| `src/index.ts` | Entry point. Loads chain config, validates pairs, starts pool monitor + route processor |
| `src/core/pool-monitor.ts` | Connects to DEX pools. WebSocket mode (Base/Arb) or HTTP polling mode (ZKsync). Emits reserve updates |
| `src/core/profitability.ts` | Calculates arbitrage profit from reserve ratios. Handles V2 constant-product math |
| `src/runtime/route-processor.ts` | Orchestrates: detect opportunity → guardrail checks → brain evaluation → tx build → paper/live execution |
| `src/execution/tx-builder.ts` | Builds the on-chain transaction calldata for FlashArbExecutor |
| `src/brain/probability-brain.ts` | Probability Brain: fingerprinting, scoring, quarantine, review cycles |
| `src/brain/fingerprint.ts` | Builds route fingerprints from family + hour bucket + gas regime + confidence |
| `src/brain/scorer.ts` | Scores opportunities (0-1) based on historical fingerprint performance |
| `src/brain/policy.ts` | Maps brain scores to actions: accept, reject, deprioritize, quarantine |
| `src/config/chains.ts` | Per-chain config: RPC URLs, block time, transport mode, price staleness |
| `src/config/dexes.ts` | DEX configs per chain: router, factory, fee, event ABIs |
| `src/monitoring/runtime-health.ts` | Tracks RPC, price feed, DB health. Writes heartbeat summaries |

### agent/

| File | Responsibility |
|------|---------------|
| `src/index.ts` | Entry point. Starts all agent loops |
| `src/interface/telegram-bot.ts` | Telegram commands: /health, /graduated, /golive, /csv, /stopscanner, /startscanner |
| `src/discovery/pool-factory-monitor.ts` | Watches DEX factories for new pool creation events |
| `src/kpi/engine.ts` | KPI calculations: win rate, PnL, brain stats |
| `src/monitoring/health-monitor.ts` | Reads scanner heartbeats, sends alerts on staleness or degradation |

### shared/

| File | Responsibility |
|------|---------------|
| `src/db.ts` | All SQLite queries. Uses better-sqlite3. Includes mapRow/mapRows for snake_case→camelCase |
| `src/types.ts` | TypeScript interfaces: ChainConfig, Pair, Trade, RouteCandidate, etc. |
| `src/constants.ts` | Chain configs, token addresses, global constants |
| `src/brain-types.ts` | Brain-specific types: BrainEvaluationInput, FingerprintStats, RouteDecisionRecord |
| `src/pricing/price-service.ts` | Chainlink oracle reads. Per-chain staleness thresholds. Caches ETH/USD quotes |

## Data Flow

```
Pool Sync event (on-chain)
  → PoolMonitor (WebSocket or HTTP polling)
    → reserve update stored in registry
      → RouteProcessor.onPoolUpdate()
        → findProfitableRoutes() — checks all pairs using this pool
          → guardrail checks (price freshness, min profit, gas)
            → ProbabilityBrain.evaluate() — fingerprint, score, policy
              → TxBuilder.build() — construct calldata
                → paper trade logged to DB / live tx submitted
```

## Key Patterns

### Snake Case / Camel Case
SQLite columns are `snake_case`. TypeScript interfaces are `camelCase`. All DB reads go through `mapRow()`/`mapRows()` in `shared/src/db.ts` which auto-converts. **New queries must use these mappers.**

### Per-Chain Price Staleness
Chainlink heartbeats differ by chain. `ChainConfig.priceMaxAgeMs` sets the threshold:
- Base: 1,800,000ms (30 min)
- Arbitrum: 1,800,000ms (30 min)
- ZKsync: 90,000,000ms (25 hours — Chainlink heartbeat is 24h on ZKsync)

### Dual Transport Mode
`PoolMonitor` supports two modes based on `ChainConfig.supportsSubscriptions`:
- `true` (Base, Arbitrum): viem WebSocket with `watchContractEvent()`
- `false` (ZKsync): HTTP polling every `blockTimeMs` (1500ms), uses `getBlockNumber()` + `getLogs()`

### SyncSwap Event Signature
SyncSwap emits `Sync(uint256, uint256)` not the standard Uniswap V2 `Sync(uint112, uint112)`. These have different topic0 hashes. SyncSwap DEX config uses `SYNCSWAP_SYNC_EVENT` with uint256 types.

### Brain Shadow Mode
The Probability Brain runs in shadow mode by default. It evaluates and records decisions but does not override guardrail accept/reject. This allows data collection before the brain influences live routing.
