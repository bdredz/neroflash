# NEROFLASH Status

Last audited: 2026-03-19
Repo baseline: `main` @ `4261730`

## Phase Tracker

| Phase | Status | Evidence |
|---|---|---|
| Phase 0 | COMPLETE | Baseline audit below; `npm run build` passed; `npm --prefix scanner test` passed (4/4); `npm --prefix contracts run compile` passed |
| Phase 1 | COMPLETE | Live pricing service added; scanner refactored off direct static ETH pricing; paper/live tx-building unified; rejection/event logging added; health summary surfaced; verification below |
| Phase 2+ | NOT STARTED | Deferred by plan |

## Current Repo Truth

- The codebase has four active layers: Solidity contract, scanner, ops agent, shared DB/types.
- The scanner architecture on `main` is now `PoolMonitor -> PriceRegistry -> PriceService -> RouteFinder -> Profitability -> TxBuilder -> TxSubmitter -> TradeLogger/shared DB`.
- PM2 still defaults all scanners to `--paper`, which is the correct current safety posture.
- The repo builds and the scanner swap-simulator tests pass, but that does not imply live readiness.
- Scanner economics no longer import a direct static ETH/USD constant; live ETH/USD now comes from the pricing service, with env fallback allowed only in explicit degraded mode.
- Paper and live now share route evaluation, gas estimation, profitability, and tx-building. They diverge at submission only.
- Route processing now emits structured decision events with rejection reasons and built-tx metadata.
- Scanner health now writes a machine-readable summary into `system_state` for Telegram/ops consumption.
- The checked-in SQLite file is effectively empty for operations: `pairs=0`, `trades=0`, `agent_decisions=0`, `daily_summary=0`.
- The current on-disk SQLite file does not yet contain `scanner_heartbeats`, so current health data is not proven by existing runtime artifacts.
- No deployed contract addresses are committed for Base, Arbitrum, or ZKsync.
- The system should be treated as paper-infrastructure code with incomplete production guardrails, not as live-ready trading software.

## Architecture Map

`PoolMonitor -> PriceRegistry -> RouteFinder -> Profitability -> TxBuilder/TxSubmitter -> TradeLogger -> shared DB`

Ops-side path:

`FactoryMonitor -> LiquidityFilter -> pairs table -> PairLifecycle/KPI/Alerts -> Telegram`

## Process Topology

- `infra/pm2.config.js` starts `base-scanner`, `arbitrum-scanner`, and `zksync-scanner` in `--paper` mode by default.
- `ops-agent` runs separately under PM2.
- Scanner startup seeds monitored pools only from DB pairs in `paper|live|optimized`.
- Discovery inserts new pools as `discovered`; they are not scanned until lifecycle promotion happens.
- Current DB baseline has no pairs, so a clean scanner run will seed zero pools unless data is populated externally.

## Remaining Paper/Live Distortions

- Paper mode now builds the same transaction payload as live mode before stopping at submission, which is the intended Phase 1 boundary.
- Live mode is still the only path that exercises nonce management, wallet signing, broadcast, receipt waits, and revert/confirm handling on chain.
- Flash sizing still depends on ETH/USD, but the value now comes from the pricing service rather than a raw static constant.
- The checked-in DB artifact still does not prove continuous paper runtime; only targeted sanity execution was verified in this phase.

## Guardrail Gaps

- Stale and low-confidence price quotes now block route processing.
- Route-finder now emits batch scan summary stats (pools scanned, candidate pairs, profitable routes by type) so operators can distinguish "no pools" from "pools exist but no profitable routes."
- Gas-price fallback is now surfaced and treated as a rejection path, but there is no separate persisted alert stream for repeated RPC degradation.
- No scanner-side contract max-trade guard reads on-chain risk params; flash-size enforcement is still env-driven off chain plus contract-side enforcement.
- `agent/src/discovery/liquidity-filter.ts` now uses live ETH pricing and the correct chain RPC config, but its TVL method is still a WETH-balance proxy rather than full reserve pricing.
- The discovery allowlist in `liquidity-filter.ts` is still Base-token-centric and not a complete multi-chain token policy.

## Observability Gaps

- Scanner health now includes price status, websocket freshness, RPC fallback/latency, DB write status, and stuck-loop detection in `system_state`.
- Structured route events now exist for `route_detected`, `route_rejected`, `route_paper_accepted`, `route_live_submitted`, `route_live_confirmed`, and `route_live_reverted`.
- Rejection reason distributions are still log-derived rather than queryable from a dedicated table.
- Pool monitor reconnect state is now exposed through the scanner health summary, but not yet elevated into first-class alerting.
- The current DB artifact contains no heartbeat rows and no trade history, so 24/7 runtime behavior is unproven.

## Static ETH Pricing Status

- Removed from scanner business logic:
  - `scanner/src/index.ts`
  - `scanner/src/core/route-finder.ts`
  - `scanner/src/execution/gas-estimator.ts`
  - `scanner/src/execution/tx-builder.ts`
  - deleted `scanner/src/config/eth-price.ts`

- Current remaining static ETH/USD usage:
  - `shared/src/pricing/price-service.ts` may read `ETH_PRICE_USD` only for explicit degraded fallback when `ALLOW_DEGRADED_PRICE_FALLBACK=true`
  - fallback quotes are marked `degraded`, `low` confidence, and `healthy=false`, so the scanner fails closed on them

- Agent-side hardcoded `3000` TVL math was removed from `agent/src/discovery/liquidity-filter.ts`

## Live Readiness Truth

- Contract compilation is verified, but deployment is still unresolved in repo state.
- The contract ABI is present, but the scanner cannot be called live safely without deployed addresses and trustworthy pricing.
- V3 simulation remains single-tick/spot-style approximation and should not be treated as live-grade execution realism.
- The current repo should not claim live readiness for Base or any other chain.

## Evidence

- `npm run build` on 2026-03-19: passed.
- `npm --prefix scanner test` on 2026-03-19: passed, 4/4 tests.
- `npm --prefix contracts run compile` on 2026-03-19: passed (`Nothing to compile`).
- SQLite inspection on 2026-03-19:
  - tables present: `agent_decisions`, `daily_summary`, `pairs`, `sqlite_sequence`, `system_state`, `trades`
  - counts: `pairs=0`, `trades=0`, `agent_decisions=0`, `daily_summary=0`
  - no current `scanner_heartbeats` table or rows in the checked-in DB artifact

## Phase 1 Evidence

- Price-service strict-mode sanity check:
  - with no configured ETH/USD feed and no degraded fallback, `getEthUsd('base')` returned no quote and health reported `healthy=false`
- Price-service degraded-mode sanity check:
  - with `ALLOW_DEGRADED_PRICE_FALLBACK=true` and `ETH_PRICE_USD=3000`, the service returned an `env_fallback` quote marked `confidence='low'`, `degraded=true`, `healthy=false`
- Paper-path sanity check:
  - `processRouteCandidate(...)` in `paper` mode returned `paper_accepted`
  - one `trades` row with `status='paper'` was written after full tx-building succeeded
- The scanner build path now requires explicit ETH/USD feed env vars for healthy operation:
  - `CHAINLINK_ETH_USD_FEED_BASE`
  - `CHAINLINK_ETH_USD_FEED_ARBITRUM`
  - `CHAINLINK_ETH_USD_FEED_ZKSYNC`

## Remaining Risks

- Healthy pricing now depends on configured oracle feed addresses; this repo still does not claim live-ready feed configuration.
- The shared price service currently prices wrapped native assets live and stablecoins at parity; broader token pricing is not implemented yet.
- Route rejection reasons are structured in logs, but not yet queryable from a dedicated analytics table.
- 24/7 operational proof still needs a real paper-mode runtime with populated pairs and observed heartbeats.

## Latest Updates

### 2026-03-19 01:01 EDT — Phase 0 Baseline

- Audited `main` against the phase docs instead of trusting prior status claims.
- Verified the current architecture and process topology from code.
- Captured current paper/live distortion points and static ETH pricing dependencies.
- Confirmed PM2 still defaults scanners to paper mode.
- Verified current build/test/compile status.
- Confirmed the checked-in DB does not yet show active pairs, trades, or heartbeat evidence.

### 2026-03-19 — Opus Phase Gate Review (Phase 0+1)

- **Verdict: APPROVED WITH CONDITIONS** — all conditions resolved in this pass.
- **MF-1 FIXED:** Route-finder now returns `RouteScanStats` (poolsScanned, directCandidatePairs, directProfitable, triangularFirstLegs, triangularProfitable). Scanner logs `route_scan_summary` event on every evaluation cycle. Operators can now diagnose "zero routes found" vs "pools exist but nothing profitable."
- **MF-2 FIXED:** Extracted `getRouteGasLimit(stepCount)` into `shared/src/constants.ts` as single source of truth. Both `scanner/src/core/profitability.ts` and `scanner/src/execution/gas-estimator.ts` now use the same function. Previous divergence (profitability capped at 450k, gas-estimator went to 600k for 4+ steps) is eliminated.
- **MF-3 FIXED:** Cleaned stale MEMORY.md entries — ETH_PRICE_USD hardcoding and minProfit:0n marked RESOLVED with resolution notes. eth-price.ts reference updated to reflect PriceService replacement.
- **MF-4 VERIFIED:** `infra_deploy_protocol.md` already contains AWS Lightsail + us-east-1. No action needed.

### 2026-03-19 01:18 EDT — Phase 1 Complete

- Added shared pricing types/token map plus live ETH/USD pricing service with oracle connector and explicit degraded fallback semantics.
- Refactored scanner economics off direct static ETH pricing and removed `scanner/src/config/eth-price.ts`.
- Unified paper/live path so paper builds the same tx payload and logs built-tx metadata before stopping short of broadcast.
- Added explicit route rejection reasons plus structured route lifecycle logging.
- Added scanner health summary surfaces for pricing, websocket freshness, RPC status, DB writes, and stuck-loop detection.
- Updated liquidity filter to use live ETH pricing instead of hardcoded `3000`.
