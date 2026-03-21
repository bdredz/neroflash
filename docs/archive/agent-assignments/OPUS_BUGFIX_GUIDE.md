# Opus Bugfix Guide — Orchestrator

> You are the Opus 4.6 orchestrator. You own the feature branch `fix/bugfix-phase3`.
> You do the foundational work, write assignment files, merge agent branches, and run verification.

---

## Phase 3 Bugfix Status

### Completed (Opus — foundational)
- [x] **#2** — Systemic camelCase/snake_case fix: Added `mapRow`/`mapRows` utilities to `shared/src/db.ts`
- [x] **#5** — Heartbeat getters now return camelCase via mapper
- [x] **#8** — pair-lifecycle.ts snake_case access fixed (mapper handles it)
- [x] **#13** — getRecentDecisions + getDailySummaries now return camelCase
- [x] **#15** — Removed duplicate CREATE INDEX statements from createSchema()

### Codex Branch: `fix/scanner-bugs` (7 issues)
- [ ] **#1** — trade-logger.ts timestamp: Date.now() → seconds
- [ ] **#3** — route-finder.ts pairId: 0 → DB lookup
- [ ] **#4** — tx-builder.ts minProfit: 0n → derive from expected profit
- [ ] **#10** — tx-submitter.ts: add retry with exponential backoff
- [ ] **#12** — Centralize ETH_PRICE_USD to scanner/src/config/eth-price.ts
- [ ] **#16** — Singleton RPC clients in gas-estimator + tx-submitter
- [ ] **#17** — Nonce mutex in nonce-manager.ts

### Gemini Branch: `fix/agent-bugs` (5 issues)
- [ ] **#6** — runHealthMonitor: async .catch() instead of try/catch
- [ ] **#7** — Daily summary: DB-backed dedup flag
- [ ] **#9** — pool-factory-monitor: try/catch in onLogs callbacks
- [ ] **#11** — Add Arbitrum + ZKsync factory addresses
- [ ] **#14** — discovered→paper: add TVL guard

---

## Merge Order

1. Opus foundational changes already on `fix/bugfix-phase3`
2. Merge `fix/scanner-bugs` (Codex) — scanner-only, no conflicts expected
3. Merge `fix/agent-bugs` (Gemini) — agent-only, no conflicts expected
4. Verify build: `tsc --noEmit` across all packages
5. Final merge to `main` after verification

## Verification Checklist

- [ ] `cd shared && npx tsc --noEmit`
- [ ] `cd scanner && npx tsc --noEmit`
- [ ] `cd agent && npx tsc --noEmit`
- [ ] All 17 issues addressed
- [ ] No `any` types introduced (except existing Telegraf casts)
- [ ] No hardcoded ETH_PRICE_USD remaining in scanner (should be centralized)
- [ ] No `SELECT *` without mapRow/mapRows in shared/db.ts
