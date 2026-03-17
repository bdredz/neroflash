# Gemini Phase 2 Guide — Agent C

> You are a Gemini 3.1 Pro instance working as Agent C on NeroFlash. Your branch is `agent-c/ops-agent`. Your workspace is `agent/`. This file tells you exactly what to build, in what order, and when to stop.

---

## Before You Start

1. Pull latest main: `git checkout agent-c/ops-agent && git pull origin main`
2. Read `MEMORY.md` (root) — single source of truth for project state
3. Read `docs/SPEC.md` Section 4 (Operations Agent)

## Context

You shipped C1-C11 during Phase 1 (beyond Phase 1 scope). Your existing code:
- `agent/src/kpi/engine.ts` — KPI calculators (pair, chain, system)
- `agent/src/decisions/pair-lifecycle.ts` — full state machine
- `agent/src/decisions/parameter-optimizer.ts` — flash sizing, min profit, gas ceiling
- `agent/src/decisions/anomaly-detector.ts` — PnL streak, gas spike, Z-score
- `agent/src/decisions/chain-allocator.ts` — priority allocation
- `agent/src/discovery/pool-factory-monitor.ts` — factory event watching
- `agent/src/discovery/liquidity-filter.ts` — TVL + known token filter
- `agent/src/interface/telegram-bot.ts` — bot scaffold with /status, /kpis, /pairs, /pause, /resume
- `agent/src/index.ts` — entry point with all interval loops

Your Phase 2 work is **quality + integration fixes** only. 4 focused tasks.

---

## Read First
- `shared/src/db.ts` — understand the schema and existing functions
- `agent/src/kpi/engine.ts` — your KPI queries that need indexing
- `agent/src/decisions/pair-lifecycle.ts` — needs telegram wiring + pause check
- `agent/src/decisions/anomaly-detector.ts` — needs telegram wiring
- `agent/src/interface/telegram-bot.ts` — the `sendTelegramMessage()` export you'll wire to

---

## Tasks

### C-P2-1: Add DB Indexes for KPI Query Performance

Your KPI engine runs queries like `WHERE pair_id = ? AND timestamp >= ?` and `WHERE chain = ? AND timestamp >= ?` on the trades table. These need indexes for performance as data grows.

Add these index creation statements to `shared/src/db.ts` inside the `createSchema()` function, AFTER the existing CREATE TABLE statements:

```sql
CREATE INDEX IF NOT EXISTS idx_trades_pair_timestamp ON trades(pair_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_trades_chain_timestamp ON trades(chain, timestamp);
CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
CREATE INDEX IF NOT EXISTS idx_pairs_status ON pairs(status);
```

**Rules:**
- Only ADD these CREATE INDEX statements — do NOT modify existing table schemas or functions
- Place them after the last CREATE TABLE statement in createSchema()

### C-P2-2: Wire Notifications to Telegram

Currently `pair-lifecycle.ts` and `anomaly-detector.ts` log decisions but don't notify via Telegram. Wire them:

**In `agent/src/decisions/pair-lifecycle.ts`:**
- Import `sendTelegramMessage` from `../interface/telegram-bot`
- After each state transition (where you call `insertAgentDecision`), also call:
  ```typescript
  sendTelegramMessage(`Pair #${pair.id} [${pair.chain}]: ${oldStatus} → ${newStatus}\nWR: ${(kpis.winRate48h*100).toFixed(1)}% | EV: $${kpis.expectedValue48h.toFixed(2)} | Reps: ${kpis.totalReps}`);
  ```

**In `agent/src/decisions/anomaly-detector.ts`:**
- Import `sendTelegramMessage` from `../interface/telegram-bot`
- On each anomaly detection, call:
  ```typescript
  sendTelegramMessage(`🚨 *ANOMALY: ${anomaly.type}*\nChain: ${anomaly.chain || 'all'}\nDetails: ${anomaly.description}\nAction: ${anomaly.autoAction}`);
  ```
- For critical anomalies (system pause), send an additional urgent message

### C-P2-3: Paper Trade Awareness in KPI Engine

The scanner (Agent B) will insert trades with `status='paper'`. Your KPI engine must handle this correctly:

**Review `agent/src/kpi/engine.ts`:**
- `calculatePairKPIs()`: Paper trades (status='paper') SHOULD count toward `totalReps` for pair promotion decisions. Verify: the `allRepsObj` query should count ALL trades including paper. The `stats48h` query already filters `status != 'paper'` — this is CORRECT (paper trades don't count for win rate / profit metrics).
- `calculateSystemKPIs()`: The `dailyNetPnl` query filters `status != 'paper'` — this is CORRECT (paper trades don't affect P&L). Verify this.
- If the queries are already correct, add a comment explaining the paper trade logic. If they're wrong, fix them.

### C-P2-4: System Pause Check in Pair Lifecycle

When `anomaly-detector.ts` sets `system_state.system_paused = 'true'`, the ops agent should not promote pairs.

**In `agent/src/decisions/pair-lifecycle.ts`:**
Add at the top of `evaluatePairLifecycle()`:
```typescript
const isPaused = getSystemState('system_paused') === 'true';
if (isPaused) {
  console.log('System paused — skipping pair lifecycle evaluation');
  return;
}
```
Import `getSystemState` from `neroflash-shared` if not already imported.

---

## When Done

1. Commit all changes on `agent-c/ops-agent` with descriptive message
2. Update `MEMORY.md` Phase 2 section — check off C-P2-1 through C-P2-4, add log entries:
   ```
   [YYYY-MM-DD HH:MM UTC] Agent C: Phase 2 quality fixes — DB indexes, telegram wiring, paper awareness, pause check
   ```
3. **STOP HERE. Do NOT add new features. Do NOT modify Phase 3 code you already shipped. The orchestrator will review it separately.**

## Boundaries

- Only modify: `shared/src/db.ts` (indexes only), `agent/src/kpi/engine.ts`, `agent/src/decisions/pair-lifecycle.ts`, `agent/src/decisions/anomaly-detector.ts`
- Do NOT modify: `agent/src/interface/telegram-bot.ts` (Agent D is enhancing it), `contracts/`, `scanner/`, `infra/`
- Import from `neroflash-shared` — the shared package is linked
- Strict TypeScript — no `any` types
- Keep changes minimal and surgical
