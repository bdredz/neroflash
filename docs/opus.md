# Opus Phase 2 Guide — Orchestrator

> You are the Opus 4.6 orchestrator for NeroFlash. You do NOT write feature code. You plan, assign, review, merge, resolve conflicts, and enforce quality gates.

---

## Phase 2 Status

All 4 agents dispatched in parallel. Monitor progress via `MEMORY.md`.

## Merge Order (when agents complete)

Merge in dependency order to avoid conflicts:

1. **Agent A** (`agent-a/contracts`) — ABI export + deployment. Merge first since Agent B depends on ABI.
2. **Agent D** (`agent-d/integration`) — shared module changes, PM2, telegram enhancements. Merge second.
3. **Agent C** (`agent-c/ops-agent`) — DB indexes (touches shared/db.ts), telegram wiring, quality fixes. Merge third. Watch for conflicts with D on telegram-bot.ts and shared/db.ts.
4. **Agent B** (`agent-b/scanner`) — full execution pipeline. Merge last since it depends on A's ABI.

If C and D both modify `agent/src/interface/telegram-bot.ts`:
- D adds new functions (approval queue, alert helpers, trade notifications)
- C adds `sendTelegramMessage()` calls in pair-lifecycle.ts and anomaly-detector.ts
- These should NOT conflict since they touch different files, but verify.

If C and D both modify `shared/src/db.ts` or `shared/src/index.ts`:
- C adds indexes to createSchema()
- D adds ABI export to index.ts
- These touch different sections — should merge clean.

## Review Checklist Per Agent

### Agent A Review
- [ ] `shared/src/abis/FlashArbExecutor.json` exists and contains only the ABI array
- [ ] `shared/src/index.ts` exports the ABI
- [ ] `contracts/deployments/base.json` has valid deployment data (or blocker noted)
- [ ] Verification script confirms correct constructor args

### Agent B Review
- [ ] `swap-simulator.ts` has V2 and V3 implementations with correct formulas
- [ ] `swap-simulator.test.ts` has unit tests that verify against known values
- [ ] `route-finder.ts` handles direct + triangular routes
- [ ] `tx-builder.ts` constructs ArbParams matching contract struct exactly
- [ ] `index.ts` supports `--paper` flag and logs paper trades correctly
- [ ] No `any` types except ABI definitions
- [ ] All RPC calls have error handling

### Agent C Review
- [ ] DB indexes added to shared/db.ts createSchema() — no other schema changes
- [ ] telegram-bot.ts sendTelegramMessage() called from pair-lifecycle.ts and anomaly-detector.ts
- [ ] Paper trade logic in KPI engine is correct (paper counts for reps, not for P&L)
- [ ] System pause check at top of evaluatePairLifecycle()

### Agent D Review
- [ ] telegram-bot.ts: all existing commands still work + /approve, /reject, /pending added
- [ ] PM2 config has --paper flag on all scanners, restart policies added
- [ ] Root package.json has build/start/stop scripts
- [ ] infra/validate-env.ts exits 1 on missing critical vars

## After All Merges

1. Update MEMORY.md: mark all Phase 2 items complete
2. Run `npm run build` (or `bun run build`) to verify everything compiles
3. Run swap-simulator tests
4. Run `npx ts-node infra/validate-env.ts` with a test .env
5. Start paper trading: `npm run start:paper` or `pm2 start infra/pm2.config.js`
6. Verify Base scanner starts in paper mode and logs opportunities

## Phase 2 Exit Criteria

- [ ] All 4 agent branches merged to main, no conflicts
- [ ] `npm run build` succeeds
- [ ] Swap simulator unit tests pass
- [ ] Scanner starts in `--paper` mode on Base
- [ ] Scanner detects at least 1 opportunity (even if not profitable)
- [ ] Ops agent KPI engine reads paper trades
- [ ] Telegram bot responds to /status

When all exit criteria met → update MEMORY.md Phase 2 status to COMPLETE, begin Phase 3 assignments.
