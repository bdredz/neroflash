# Agent C Assignment: Operations Agent + Discovery Pipeline

**Model:** Gemini 3.1 Pro
**Branch:** `agent-c/ops-agent`
**Workspace:** `agent/`
**Dependencies:** Agent D shared/src/types.ts and db.ts (stub if not ready)

## Read First
- `docs/SPEC.md` Sections 4 and 5

## Overview
Build the autonomous decision-making layer. Reads trade data from SQLite, computes rolling KPIs, manages pair lifecycles, optimizes parameters, handles auto-scaling. Humans intervene only at checkpoints via Telegram.

## Tasks

### C1: Scaffolding
agent/package.json: better-sqlite3, pino, dotenv, viem (for factory monitoring), telegraf
agent/tsconfig.json: ES2022, strict

### C2: KPI Engine (kpi/engine.ts)
Rolling window calculators reading from trades table:
- PairKPIs: winRate48h, expectedValue48h, avgProfitPerWin, avgGasCost, totalReps, liveReps
- ChainKPIs: winsPerDay7d, avgProfit7d, performanceScore, gasEfficiency
- SystemKPIs: dailyNetPnl, hourlyThroughput, activePairs, conversionRate30d, consecutiveNegDays
All queries must use indexed columns, complete in <100ms. Runs every 60s.

### C3: Pair Lifecycle (decisions/pair-lifecycle.ts)
State machine: DISCOVERED->PAPER->LIVE->OPTIMIZED or DEGRADED->ARCHIVED
Transitions:
- Paper->Live: reps>=50, winRate>0.08, EV>$0.50
- Live->Optimized: liveReps>=200, winRate>0.10, EV>$1.00
- Live/Optimized->Degraded: winRate<0.05
- Degraded->Archived: winRate<0.01 for 7 days
- Degraded->Live: winRate>0.08 (recovery)
Every transition: update pairs table, log to agent_decisions with KPI snapshot, emit notification.

### C4: Parameter Optimizer (decisions/parameter-optimizer.ts)
Flash loan sizing: Paper=N/A, New live(<50 reps)=$1K-$5K, Established(50-200)=$5K-$20K, Optimized(200+)=$20K-$50K. Scale linearly by win rate within band.
Min profit: tighten if gasEfficiency>15%.
Gas ceiling: raise during congestion.
All adjustments logged to agent_decisions.

### C5: Chain Allocator (decisions/chain-allocator.ts)
Priority = chain_performance_score / sum(all_scores). Output: ChainAllocation[] with priority (0-1) and maxConcurrentPairs.

### C6: Anomaly Detector (decisions/anomaly-detector.ts)
Checks: PnL streak (2+ neg days), gas spike (>25% ratio 24h), Z-score on daily P&L (>2 std devs below mean).
Critical anomalies set system_state.paused=true in DB. Scanner checks every 10s.

### C7: Pool Factory Monitor (discovery/pool-factory-monitor.ts)
Watch PairCreated (V2) and PoolCreated (V3) on factory contracts per chain. On new pool: check TVL>$50K, check token known or active, add to pairs as discovered. Scanner picks up automatically.

### C8: Liquidity Filter (discovery/liquidity-filter.ts)
Check on-chain reserves, compute TVL. Thresholds: TVL>$50K, one known token, at least 1 swap in 24h.

### C9: Telegram Bot (interface/telegram-bot.ts)
Using telegraf: Daily 8am UTC summary, anomaly alerts, approval prompts.
Commands: /status, /pairs (top 10 by EV), /pause, /resume (requires confirm), /kpis

### C10: Audit Logger (data/audit-log.ts)
Every auto-decision logged with type, pairId, chain, reasoning (KPI JSON), old/new values.

### C11: Entry Point (index.ts)
KPI engine 60s interval, pair lifecycle 5min, parameter optimizer 15min, anomaly detector 60s, factory monitors all chains, Telegram bot. Graceful shutdown.

## Deliverables
1. Complete agent/ directory
2. Working KPI engine reading from SQLite
3. Working pair lifecycle with all transitions
4. Working Telegram bot with all commands
5. Pool factory monitor for Base (minimum)
6. All decisions logged

## Quality
- Strict TypeScript, no any
- Every state transition logged
- KPI queries bounded by time window
- Telegram handles errors gracefully
- All thresholds from env/constants (no magic numbers)
- Unit tests for KPI calculations
