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
| A | Codex | PHASE 2 COMPLETE | ABI exported; Base deploy blocked on env vars | FLASH_API_KEY, BASE_RPC_URL, DEPLOYER_PRIVATE_KEY |
| B | Codex | PHASE 2 COMPLETE | Scanner pipeline shipped + 4/4 tests pass | — |
| C | Gemini | PHASE 2 COMPLETE | Quality fixes merged to main | — |
| D | Sonnet | PHASE 2 COMPLETE | Telegram, PM2, build scripts merged to main | — |
| Orchestrator | Opus | ACTIVE | All Phase 2 merged — paper trading setup next | — |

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

> Status: COMPLETE — all agent work merged to main

- [x] A: ABIs exported to shared/src/abis/ (A-P2-1)
- [ ] A: Contracts deployed to Base mainnet (A-P2-2) — BLOCKED on env vars
- [ ] A: Post-deployment verification (A-P2-3) — BLOCKED on deploy
- [x] B: swap-simulator.ts + unit tests 4/4 pass (B-P2-1)
- [x] B: route-finder.ts direct + triangular (B-P2-2)
- [x] B: profitability.ts (B-P2-3)
- [x] B: tx-builder.ts (B-P2-4)
- [x] B: tx-submitter.ts (B-P2-5)
- [x] B: gas-estimator.ts + nonce-manager.ts (B-P2-6)
- [x] B: index.ts with --paper mode (B-P2-7)
- [x] B: trade-logger.ts (B-P2-8)
- [x] C: pool-factory-monitor.ts + liquidity-filter.ts (shipped in Phase 1)
- [x] C: DB indexes for KPI queries (C-P2-1)
- [x] C: Wire notifications to Telegram (C-P2-2)
- [x] C: Paper trade awareness in KPI engine (C-P2-3)
- [x] C: System pause check in lifecycle (C-P2-4)
- [x] D: Telegram bot enhancement — /approve, /reject, /pending, alerts, trade notifs (D-P2-1)
- [x] D: PM2 config — paper mode default, restart policies (D-P2-2)
- [x] D: ABI type export prepared in shared (D-P2-3)
- [x] D: Build scripts in root package.json (D-P2-4)
- [x] D: Environment validation script (D-P2-5)
- [ ] Orchestrator: end-to-end paper trade test on Base passes

### Log

```
[2026-03-17 08:24 UTC] Agent C: shipped pool-factory-monitor.ts, liquidity-filter.ts, telegram-bot.ts, audit-log.ts, index.ts
[2026-03-17 09:10 UTC] Orchestrator: Phase 2 guide files created (docs/codex.md, gemini.md, sonnet.md, opus.md)
[2026-03-17 09:15 UTC] Agent D+C: Phase 2 work shipped — telegram enhanced, PM2 hardened, DB indexes, lifecycle wiring, paper awareness
[2026-03-17 09:20 UTC] Orchestrator: merged agent-d/integration to main (commit 9635b1a). D+C Phase 2 complete.
[2026-03-17 13:55 UTC] Agent A: exported FlashArbExecutor ABI to shared barrel; Base deploy blocked pending env vars
[2026-03-17 13:55 UTC] Agent B: shipped Phase 2 scanner pipeline — swap simulator/tests, route finder, profitability, gas/nonce/tx pipeline, trade logger, paper-mode entry point
[2026-03-17 14:10 UTC] Orchestrator: merged codex/agent-ab-phase2 to main. All Phase 2 code complete. Paper trading next.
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
[2026-03-18 03:25 UTC] Agent C: shipped 5 bug fixes (async, dedupe, try/catch, multi-chain factory, TVL guard) on fix/agent-bugs branch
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
[2026-03-17] DECISION: Phase 2 assignments phase-gated — agents told to STOP after Phase 2 tasks — ACTIVE
[2026-03-17] DECISION: Agent D enhances Agent C's telegram-bot.ts scaffold (not separate bot) — RESOLVED
[2026-03-17] DECISION: PM2 starts scanners in --paper mode by default for safety — ACTIVE
[2026-03-17] DECISION: Agent B can proceed without ABI (soft dep) — extract from contract source as fallback — ACTIVE
[2026-03-17] DECISION: Scanner execution imports compiled FlashArbExecutor ABI from shared; local fallback ABI for raw API key only — ACTIVE
[2026-03-17] ISSUE: Gemini reverted main + agent-d/integration branches during Phase 2. Recovered via dangling commit 9635b1a. — RESOLVED
[2026-03-17] ISSUE: Base deployment blocked — FLASH_API_KEY, BASE_RPC_URL, DEPLOYER_PRIVATE_KEY not set — OPEN
[2026-03-17] NOTE: Must use Node <=24 for better-sqlite3 native compilation — ACTIVE
[2026-03-17] NOTE: V3 swap simulator uses spot-price approximation (no tick traversal) — acceptable for paper, needs upgrade for live — TRACKED
[2026-03-17] NOTE: tx-builder passes minProfit: 0n — must be fixed before live trading — RESOLVED (minProfit now 50% of expectedProfit)
[2026-03-17] NOTE: ETH_PRICE_USD hardcoded at $3000 in 3 scanner files — should centralize — RESOLVED (replaced by PriceService with Chainlink oracle; env fallback is explicit degraded-only)
[2026-03-17] NOTE: Architecture: PoolMonitor -> PriceRegistry -> RouteFinder/Profitability -> TxBuilder/TxSubmitter -> TradeLogger/shared DB
```

## 2026-03-24 — Zero-Trust A2-A4 Alignment

### What changed
- A2 size-ladder logs now include `routeType`, `routeSource`, `routeFamily`, `routerAddresses`, and `quoteAttempted`
- A4 decoder test harness now uses a repo-valid built-module load path and passes 6/6 locally
- A3 quoter audit reconciled to current local config and local export evidence for active Base/Arbitrum families
- Zero-trust status/evidence docs updated to local worktree truth; A2 remained evidence-blocked, A3/A4 verified

### Decisions
- Local worktree was the source of truth for zero-trust review before push/deploy
- JSONL exports were more trustworthy than the local SQLite file for pre-deploy zero-trust field evidence
- A5 stayed blocked until a fresh runtime cohort contained `size_ladder_band` events

### Gotchas
- Fresh local Arbitrum scanner run produced `0` active pairs, so no post-patch band-event cohort existed in-repo
- Historical exports proved heuristic-only paper reverts; they did not prove post-patch A2 band-level outcomes

## 2026-03-24 — A2 Live Runtime Halt

### What changed
- Deployed commit `e590f9d` to the VPS and restarted Base + Arbitrum paper scanners
- Verified PM2 PIDs `112258` (Base) and `112259` (Arbitrum) online after restart
- Captured fresh post-restart live runtime evidence from VPS logs and SQLite
- Updated zero-trust evidence/status docs from deployed-runtime truth

### Decisions
- Treat post-restart live runtime as the only admissible A2 evidence cohort
- Keep A2 in HALT because active pairs exist but `directProfitable=0` keeps `totalRoutes=0` and prevents the ladder from running
- Do not open A5 until a fresh post-restart cohort reaches `size_ladder_band`

### Gotchas
- Arbitrum PM2 stdout log is `/home/ubuntu/logs/arb-scanner-out.log`, not `arbitrum-scanner-out.log`
- The six trades at `18:14:30-31 UTC` were emitted by pre-restart PIDs and cannot prove post-patch ladder behavior
- Base A4 fix is test-verified locally, but fresh post-restart live validation has not occurred because no new Base sim revert has been emitted by the restarted PID

## 2026-03-24 — A4.5 Pre-Ladder Admission Diagnostic

### What changed
- Added `pre_ladder_direct_rejected` logging and expanded direct-route rejection counters in `route-finder`
- Added bounded paper-only native spot checks for near-zero rejected direct candidates
- Deployed A4.5 instrumentation to the VPS and captured fresh Base + Arbitrum live-runtime evidence
- Wrote a dedicated pre-ladder admission evidence doc and updated control docs/index

### Decisions
- Classify the sampled live state as `TRUE_NO_EDGE_PRE_LADDER`, not as a quote-layer failure
- Keep A2 halted because the ladder still does not run
- Route the next node toward bounded paper-only economics tuning, not quoter plumbing

### Gotchas
- Base generated far more repeated reject events than Arbitrum in the same sample window, so future evidence extraction should aggregate by pair and direction, not raw line count alone
- Arbitrum heuristic outputs were materially more optimistic than native quotes, but both remained negative
- VPS deployment had to use cherry-pick because `/home/ubuntu` `main` contains local data-export commits and cannot be plain-pulled deterministically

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
| docs/codex.md | Codex Phase 2 guide |
| docs/gemini.md | Gemini Phase 2 guide |
| docs/sonnet.md | Sonnet Phase 2 guide |
| docs/opus.md | Opus Phase 2 guide |
| contracts/src/FlashArbExecutor.sol | Original contract (source of truth) |
| shared/src/abis/FlashArbExecutor.json | Compiled ABI (exported by Agent A) |
| infra/.env.example | All environment variables |
| infra/pm2.config.js | Production process config |
| infra/validate-env.ts | Environment variable validator |

## 2026-03-17 — Scanner Bugfix Assignment

### What changed
- Fixed scanner trade timestamps to persist Unix seconds in `scanner/src/data/trade-logger.ts`.
- Centralized ETH pricing into `shared/src/pricing/price-service.ts` with Chainlink oracle connector (replaced deleted `scanner/src/config/eth-price.ts`).
- Added direct-route `pairId` lookup in `scanner/src/core/route-finder.ts`; triangular routes still use `0`.
- Replaced `minProfit: 0n` with a 50% expected-profit guard in `scanner/src/execution/tx-builder.ts`.
- Added retry/backoff plus cached RPC clients in `scanner/src/execution/tx-submitter.ts`, and cached public clients in `scanner/src/execution/gas-estimator.ts`.

### Decisions
- Architecture Map: `PoolMonitor -> PriceRegistry -> RouteFinder -> Profitability -> TxBuilder/TxSubmitter -> TradeLogger/shared DB`.
- `route-finder` now depends on shared DB pair metadata for direct-route logging, but lookup remains fallback-safe with `0` when no pair matches.
- Verification was run with explicit Node 22 path because the default Node 25 binary is broken on this machine.

### Gotchas
- RPC retry currently wraps submission/receipt flow for transient transport errors only; revert-style errors short-circuit.
- Direct-route `pairId` lookup assumes pool addresses in `pairs` match registry pool addresses exactly.

## 2026-03-19 — Phase 1 Pricing And Fidelity

### What changed
- Added shared pricing modules for quote types, token mapping, oracle reads, and price-service caching/fallback behavior.
- Refactored scanner route economics to use live ETH/USD quotes from PriceService (Chainlink oracle with explicit degraded fallback).
- Unified paper/live execution so paper mode now builds the same calldata and tx metadata before diverging at submission.
- Added structured route decision logging with rejection reasons and built-tx metadata, plus scanner health summaries in `system_state`.
- Updated `agent/src/discovery/liquidity-filter.ts` to use live ETH pricing and correct chain RPC config instead of hardcoded `3000`.

### Decisions
- Architecture Map: `PoolMonitor -> PriceRegistry -> PriceService -> RouteFinder -> Profitability -> TxBuilder/TxSubmitter -> TradeLogger/shared DB`.
- Degraded ETH/USD fallback remains env-driven only; fallback quotes are marked low-confidence and fail closed for route execution.
- Gas-price fallback is now surfaced as degraded RPC health and treated as a rejection path rather than a silent economic assumption.

### Gotchas
- Healthy pricing now depends on configured `CHAINLINK_ETH_USD_FEED_*` env vars; without them, scanner pricing health stays unhealthy unless degraded fallback is explicitly enabled.
- The price service currently covers wrapped native assets live and stablecoins at parity; broader token pricing is still future work.

## 2026-03-19 — Probability Brain Integrated

### What changed
- Added shared Probability Brain contracts in `shared/src/brain-types.ts` and extended DB/schema support for `route_decisions`, `fingerprint_stats`, `brain_actions`, and trade-to-decision linkage.
- Wired scanner hot path to evaluate each profitable route through `scanner/src/brain/probability-brain.ts` before final paper/live acceptance, while preserving shadow and paper-safe modes via policy config.
- Extended trade logging to persist fingerprint, score, confidence, regime, applied decision, and route-decision linkage for later calibration and review.
- Enabled periodic scanner-side brain review loops that update fingerprint rollups, quarantine/recovery actions, and `brain_health_*` / `brain_review_*` summaries in `system_state`.
- Added agent-side parsing/alerts for degraded brain state and new fingerprint quarantines, and kept scanner tests running for both math and brain policy paths.

### Decisions
- Architecture Map: `PoolMonitor -> PriceRegistry -> PriceService -> RouteFinder -> Profitability -> ProbabilityBrain -> TxBuilder/TxSubmitter -> TradeLogger/shared DB -> KPI/Alerts`.
- Probability Brain stays deterministic and local-only in the hot path: no network calls, no LLM usage, and policy defaults remain safe through `shadow`/`paper`/`live` modes.
- Guardrail rejections are recorded into `route_decisions` as explicit brain/guardrail context so paper/live outcomes can be joined back to their decision path.

### Gotchas
- Brain review/alert quality depends on the scanner staying up long enough to emit `brain_health_*` and `brain_review_*` summaries; a fresh DB will look sparse until routes accumulate.
- Trade records now carry applied brain metadata; if future migrations touch trade schema again, preserve `route_decision_id`, `brain_score`, `brain_confidence`, and `brain_regime` for KPI continuity.

## 2026-03-24 — Reconciled A5 Economics Unlock

### What changed
- Reconciled the controlling zero-trust plan so A5 is now the active bounded paper-only economics tuning node after A4.5 proved `TRUE_NO_EDGE_PRE_LADDER`.
- Updated system status, funnel evidence, pre-ladder evidence, milestone, and doc index to reflect `A5 [CURRENT]`, `A2 [HALT]`, and `Stage 2 [BLOCKED]`.
- Added route-scan logging for `configuredFlashAmountUsd`, `effectiveFlashAmountWei`, `flashAmountCapSource`, and optional `paperExperimentId` so A5 cohorts are self-describing.

### Decisions
- Architecture Map: `PoolMonitor -> PriceRegistry -> findRoutes(pre-ladder admission) -> processRouteCandidate(post-admission net gate) -> SizeLadder -> NativeQuote -> Sim/TradeLogger`.
- A5 lane 1 must change `FLASH_AMOUNT_USD` first, because pre-ladder admission depends on `flashAmount` and post-admission ladder bands cannot unlock routes by themselves.
- `MIN_PROFIT_USD` remains a valid lane-2 lever only after a route survives admission and reaches the post-admission profitability gate.

### Gotchas
- Production runtime is still `96821b0`; the new flash-amount experiment metadata is local repo truth until a later push/deploy.
- Shared-state actions remain blocked by the unexpected `.claude/worktrees/elated-sanderson` worktree until the operator confirms it is safe to proceed.
- The current live sample proved no-edge at the present flash amount; A5 must not claim ladder/quote conclusions until fresh bounded paper evidence exists.
