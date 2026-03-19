# NEROFLASH Status

Last audited: 2026-03-19
Repo baseline: `main` @ `4261730`

## Phase Tracker

| Phase | Status | Evidence |
|---|---|---|
| Phase 0 | COMPLETE | Baseline audit below; `npm run build` passed; `npm --prefix scanner test` passed (4/4); `npm --prefix contracts run compile` passed |
| Phase 1 | IN PROGRESS | Not started in code at this checkpoint |
| Phase 2+ | NOT STARTED | Deferred by plan |

## Current Repo Truth

- The codebase has four active layers: Solidity contract, scanner, ops agent, shared DB/types.
- The scanner architecture on `main` is still `PoolMonitor -> PriceRegistry -> RouteFinder -> Profitability -> TxBuilder -> TxSubmitter -> TradeLogger/shared DB`.
- PM2 still defaults all scanners to `--paper`, which is the correct current safety posture.
- The repo builds and the scanner swap-simulator tests pass, but that does not imply live readiness.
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

## Verified Paper/Live Distortions

- Paper mode exits before `buildArbTx()` and before submission, so it does not build the full calldata/params that live mode would send.
- Paper mode logs only a coarse `"paper opportunity"` event and a `trades` row with `status='paper'`; it does not log built transaction metadata.
- Live mode is the only path that currently exercises contract address validation, calldata generation, nonce flow, gas estimation for submission, and receipt parsing.
- `FLASH_AMOUNT_USD` sizing is converted to WETH using static ETH/USD, so both paper and live share the same distortion before execution.
- Profitability and min-profit thresholds depend on static ETH/USD, so route acceptance is economically distorted in both paper and live.

## Guardrail Gaps

- No live pricing service exists yet. Freshness, confidence, and degraded-mode state are absent.
- There is no fail-closed guard for stale or low-confidence pricing because there is no pricing confidence model.
- Route rejection is mostly silent. Unprofitable, malformed, or unsupported routes usually return early with no explicit rejection reason.
- Gas estimation silently falls back to `DEFAULT_GAS_PRICE_GWEI` with no degraded-mode signal.
- Paper mode does not verify tx-building success because it skips tx building entirely.
- No route latency guardrail exists even though detection/build latency is relevant to execution quality.
- No flash-size guardrail is enforced in scanner code beyond env sizing and eventual contract checks.
- `agent/src/discovery/liquidity-filter.ts` is still a placeholder TVL estimator with a hardcoded ETH price, a stub success path, and an env-name mismatch (`BASE_HTTP_RPC` vs `ALCHEMY_BASE_HTTP`).

## Observability Gaps

- Health visibility is limited to scanner heartbeats plus Telegram summaries; there is no scanner-side health surface for price freshness, websocket freshness, RPC latency, or DB write status.
- No structured route lifecycle events exist for `route_detected`, `route_rejected`, `route_paper_accepted`, or degraded feed states.
- Rejection reason distributions are not recorded anywhere.
- Built transaction metadata is not logged for paper or live decisions.
- Pool monitor reconnects are logged locally but not surfaced as an operator health state.
- The current DB artifact contains no heartbeat rows and no trade history, so 24/7 runtime behavior is unproven.

## Static ETH Pricing Impact Map

Direct dependency points:

- `scanner/src/config/eth-price.ts`: central static `ETH_PRICE_USD` fallback (`3000`) remains the scanner price source.
- `scanner/src/index.ts`: uses static ETH/USD for profitability input, flash amount sizing (`FLASH_AMOUNT_USD -> wei`), and USD conversion for fees/profit.
- `scanner/src/core/route-finder.ts`: computes `expectedProfitUsd` from WETH-denominated profit using static ETH/USD.
- `scanner/src/execution/gas-estimator.ts`: converts gas cost to USD using static ETH/USD.
- `scanner/src/execution/tx-builder.ts`: converts expected USD profit back to wei for `minProfit`.

Indirect economic dependency:

- `scanner/src/core/profitability.ts`: accepts an ETH/USD scalar and uses it for gas/flash-fee/profit decisions.

Additional hardcoded ETH pricing outside scanner core:

- `agent/src/discovery/liquidity-filter.ts`: approximates TVL as `reserveEth * 3000 * 2` and returns a stub TVL when RPC is missing.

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

## Latest Updates

### 2026-03-19 01:01 EDT — Phase 0 Baseline

- Audited `main` against the phase docs instead of trusting prior status claims.
- Verified the current architecture and process topology from code.
- Captured current paper/live distortion points and static ETH pricing dependencies.
- Confirmed PM2 still defaults scanners to paper mode.
- Verified current build/test/compile status.
- Confirmed the checked-in DB does not yet show active pairs, trades, or heartbeat evidence.
