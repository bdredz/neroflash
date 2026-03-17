# MEMORY.md — NeroFlash Project State

> This file is the single source of truth for project status. Every agent and the orchestrator reads this before starting work. Update after every task completion with a timestamped entry. Keep entries concise — one line per update, grouped by phase.

---

## Project

- **Name:** NeroFlash
- **Repo:** neroflash
- **Type:** Multi-chain flash loan arbitrage system (Base, Arbitrum, ZKsync Era)
- **Target:** 40 wins/day by week 5-6
- **Owner:** Nero AI Consulting LLC

## Branch Strategy

- `main` — protected, orchestrator merges only
- `agent-a/contracts` — Codex: Solidity + Hardhat
- `agent-b/scanner` — Codex: scanner + execution
- `agent-c/ops-agent` — Gemini: operations agent + discovery
- `agent-d/integration` — Sonnet: shared types, DB, infra

## Agent Status

| Agent | Model | Status | Current Task | Blocked On |
|-------|-------|--------|-------------|------------|
| A | Codex | PHASE 1 COMPLETE | Merged to main | — |
| B | Codex | PHASE 1 COMPLETE | Merged to main | — |
| C | Gemini | PHASE 1 COMPLETE | Merged to main | — |
| D | Sonnet | PHASE 1 COMPLETE | Merged to main | — |
| Orchestrator | Opus | ACTIVE | Phase 1 complete, preparing Phase 2 | — |

## Deployed Contracts

| Chain | Address | Verified | Date |
|-------|---------|----------|------|
| Base | — | — | — |
| Arbitrum | — | — | — |
| ZKsync | — | — | — |

## Live Metrics

| Metric | Value | Updated |
|--------|-------|---------|
| Wins/day | 0 | — |
| Active pairs | 0 | — |
| Chains live | 0 | — |
| Daily net P&L | $0 | — |

---

## Phase 1: Foundation

> Status: COMPLETE

- [x] D: shared/src/types.ts shipped
- [x] D: shared/src/db.ts shipped
- [x] D: shared/src/constants.ts shipped
- [x] A: FlashArbExecutor.sol modified (constructor refactor + bug fixes #1, #5)
- [x] A: Hardhat config + deploy scripts created
- [x] A: Contract compiles cleanly (ethers dep added, lockfile shipped)
- [x] B: scanner/package.json + tsconfig.json
- [x] B: pool-monitor.ts + price-registry.ts
- [x] C: agent/package.json + tsconfig.json
- [x] C: kpi/engine.ts + pair-lifecycle.ts
- [x] Orchestrator: all branches merged to main, no conflicts

### Log

```
[2026-03-17 08:00 UTC] Agent D: shipped types.ts, db.ts, constants.ts, index.ts, package.json, tsconfig.json
[2026-03-17 08:00 UTC] Orchestrator: merged agent-d/integration to main (commit 26e632f)
[2026-03-17 08:05 UTC] Agent A: shipped contract mods (A1-A3), hardhat.config.ts, deploy/, verify/, package.json
[2026-03-17 08:05 UTC] Orchestrator: merged agent-a/contracts to main (commit 0408b34). Fixed missing totalProfitTransferred in _executeWithOwnCapital.
[2026-03-17 08:05 UTC] Orchestrator: Agents B and C UNBLOCKED — main has shared foundation + contract.
[2026-03-17 08:15 UTC] Agent A: added ethers ^6.15.0 dep + pnpm lockfile (Codex completion)
[2026-03-17 08:15 UTC] Orchestrator: merged agent-a/contracts to main (commit b2e6cd0). Agent A Phase 1 fully complete.
[2026-03-17 08:24 UTC] Agent C: shipped agent scaffold, kpi/engine.ts, pair-lifecycle.ts.
[2026-03-17 08:25 UTC] Agent B: shipped scanner Phase 1 (B1-B5) — configs, pool-monitor, price-registry
[2026-03-17 08:30 UTC] Orchestrator: merged agent-b/scanner to main (commit 2edf7ed). All B1-B5 verified.
[2026-03-17 08:35 UTC] Orchestrator: merged agent-c/ops-agent to main (commit 70a6d22). C shipped C1-C11 (beyond Phase 1 scope).
[2026-03-17 08:35 UTC] Orchestrator: PHASE 1 COMPLETE. All 4 agents merged to main, no conflicts.
```

---

## Phase 2: Execution Pipeline

> Status: IN PROGRESS

- [ ] A: Contracts deployed to Base (testnet or mainnet)
- [x] A: ABIs exported to shared/src/abis/
- [x] B: swap-simulator.ts (V2 + V3 single-tick, unit tests pass)
- [x] B: route-finder.ts (direct + triangular)
- [x] B: tx-builder.ts + tx-submitter.ts + gas-estimator.ts
- [x] B: profitability.ts + trade-logger.ts + paper mode entrypoint
- [x] C: pool-factory-monitor.ts + liquidity-filter.ts
- [x] C-P2-1: Add DB Indexes for KPI Query Performance
- [x] C-P2-2: Wire Notifications to Telegram
- [x] C-P2-3: Paper Trade Awareness in KPI Engine
- [x] C-P2-4: System Pause Check in Pair Lifecycle
- [ ] D: telegram-bot.ts + PM2 config finalized
- [ ] Orchestrator: end-to-end paper trade test on Base passes

### Log

```
[2026-03-17 08:24 UTC] Agent C: shipped pool-factory-monitor.ts, liquidity-filter.ts, telegram-bot.ts, audit-log.ts, index.ts
[2026-03-17 09:15 UTC] Agent C: Phase 2 quality fixes — DB indexes, telegram wiring, paper awareness, pause check
[2026-03-17 13:55 UTC] Agent A: exported FlashArbExecutor ABI to shared barrel; Base deploy blocked pending FLASH_API_KEY, BASE_RPC_URL, DEPLOYER_PRIVATE_KEY
[2026-03-17 13:55 UTC] Agent B: shipped Phase 2 scanner pipeline — swap simulator/tests, route finder, profitability, gas/nonce/tx pipeline, trade logger, paper-mode entry point
```

---

## Phase 3: Live + Multi-Chain

> Status: NOT STARTED

- [ ] A: Deployed to Arbitrum and ZKsync
- [ ] B: Chain-specific pool configs for Arb + ZKsync
- [x] C: parameter-optimizer.ts + anomaly-detector.ts + chain-allocator.ts
- [ ] D: Telegram alerts wired to agent decisions
- [ ] Orchestrator: first live trade on Base confirmed
- [ ] Orchestrator: deployed to VPS

### Log

```
[2026-03-17 08:24 UTC] Agent C: shipped parameter-optimizer.ts, anomaly-detector.ts, chain-allocator.ts
```

---

## Phase 4-5: Scale + Optimize

> Status: NOT STARTED

- [ ] All 3 chains live
- [ ] Auto-discovery running
- [ ] Paper pairs graduating to live
- [ ] 3-8 wins/day achieved
- [ ] 8-12 wins/day achieved
- [ ] Operations agent running autonomously

### Log

```
```

---

## Phase 6: Autonomous Scaling (Phase 1 Spec Target)

> Status: NOT STARTED

- [ ] 15-20 wins/day sustained for 7 days
- [ ] 200+ active pairs across chains
- [ ] Human involvement at Telegram approvals only
- [ ] Phase 2 spec decision framework triggered (see docs/PHASE_2_SPEC.md Section 6)

### Log

```
```

---

## Phase 2 Spec: Scaling to 40 (Future)

> Status: SPEC COMPLETE, NOT STARTED
> Trigger: sustained 15+ wins/day for 7 consecutive days
> Spec: docs/PHASE_2_SPEC.md

- [ ] Decision framework evaluated (CEX feed vs multi-tick V3 vs cross-rollup)
- [ ] Priority feature selected based on Phase 1 data
- [ ] Feature 1 built and integrated
- [ ] Feature 2 built and integrated
- [ ] Feature 3 built and integrated
- [ ] 40 wins/day sustained

### Log

```
```

---

## Known Issues / Decisions

```
// Track blockers, architectural decisions, and deferred items here
// Format: [YYYY-MM-DD] ISSUE/DECISION: description — STATUS
[2026-03-17] ISSUE: Base deployment and verification remain blocked until FLASH_API_KEY, BASE_RPC_URL, and DEPLOYER_PRIVATE_KEY are provided — OPEN
[2026-03-17] DECISION: Scanner execution now imports the compiled FlashArbExecutor ABI from shared; local fallback ABI remains only for raw API key handling — ACTIVE
[2026-03-17] Architecture Map: PoolMonitor -> PriceRegistry -> RouteFinder/Profitability -> TxBuilder/TxSubmitter -> TradeLogger/shared DB
```

---

## Key Files Reference

| File | Purpose |
|------|---------|
| docs/SPEC.md | Full Phase 1 technical spec |
| docs/PHASE_2_SPEC.md | Scaling spec (CEX feed, multi-tick V3, cross-rollup) |
| docs/AGENT_A_ASSIGNMENT.md | Codex contract tasks |
| docs/AGENT_B_ASSIGNMENT.md | Codex scanner tasks |
| docs/AGENT_C_ASSIGNMENT.md | Gemini ops agent tasks |
| docs/AGENT_D_ASSIGNMENT.md | Sonnet integration tasks |
| contracts/src/FlashArbExecutor.sol | Original contract (source of truth) |
| infra/.env.example | All environment variables |
| infra/pm2.config.js | Production process config |
