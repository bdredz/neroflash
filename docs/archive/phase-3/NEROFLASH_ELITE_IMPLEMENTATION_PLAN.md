# NEROFLASH_ELITE_IMPLEMENTATION_PLAN.md

## Objective

Build an elite, production-faithful, always-on paper-trading system first, then graduate the narrowest proven edge into live trading. The immediate goal is **trustworthy 24/7 data under real market conditions**, not feature vanity. Every change must improve one or more of:

1. paper/live fidelity
2. speed to safe live deployment
3. low latency / uptime / observability
4. guardrails against false positives, bad sizing, or silent failure

This plan is intentionally phase-gated. No phase may be declared complete merely because code exists; it must pass verification and produce evidence.

---

## Source-of-truth alignment

The current repo state already confirms the exact weak points this plan addresses:

- scanner pricing is still anchored to a centralized hardcoded `ETH_PRICE_USD` fallback with an explicit TODO to replace it with a live oracle feed
- `scanner/src/index.ts`, `scanner/src/core/profitability.ts`, and `scanner/src/execution/tx-builder.ts` still depend on that ETH/USD scalar
- `agent/src/discovery/liquidity-filter.ts` still has placeholder TVL logic and a production TODO to price reserves via an oracle
- `MEMORY.md` explicitly flags V3 simulation as acceptable for paper but needing upgrade for live, and notes ETH price hardcoding as a tracked issue
- PM2 already defaults scanners to `--paper`, which is the right safety posture

This plan does **not** assume those issues are already solved. It treats them as open until proven fixed end-to-end.

---

## Non-negotiable principles

### A. Production-faithful paper mode
Paper mode must share the same path as live mode up until the final signed/broadcasted transaction. If paper diverges upstream, data quality is compromised.

### B. No silent degradation
If a price feed, websocket, RPC, DB write, or health path fails, the system must surface it. Degraded mode must be explicit.

### C. Guardrails over optimism
If price confidence is low, freshness is stale, route simulation is weak, or estimated economics are incomplete, the system must reject the route rather than pretend.

### D. Narrow live before broad live
Promote only the smallest proven slice into live trading: one chain, one route family, one pair family, hard caps.

### E. Evidence beats intuition
All rollout decisions must come from route-level logs, paper-trade evidence, latency metrics, and expected-vs-realized drift, not “it feels close.”

---

## Target operating model

### Immediate milestone
**24/7 production-faithful paper trading on Base with full observability, live pricing, explicit route rejection reasons, and health alerts.**

### Next milestone
**Oracle-backed/staleness-backed paper trading on Base WETH/USDC with confidence/freshness gates and route-source attribution.**

### First live milestone
**Live trading only for the highest-confidence, highest-quality proven slice with tight max size, kill switch, and alerting.**

---

## Phase structure

## Phase 0 — Baseline audit and freeze
Goal: establish truth before new code lands.

### Deliverables
- Create a fresh architecture note in root summarizing the current path:
  - PoolMonitor -> PriceRegistry -> RouteFinder -> Profitability -> TxBuilder/TxSubmitter -> TradeLogger/shared DB
- Create a “known distortions” checklist from `MEMORY.md`
- Confirm all current paper/live divergence points
- Confirm current process topology and default PM2 paper mode
- Confirm current env validation and DB paths
- Add a single root status doc to update after each phase

### Acceptance
- Repo has a written baseline and open-risk list
- No one claims “done” on pricing or live readiness before this audit is committed

---

## Phase 1 — Production-faithful paper core
Goal: make paper mode worthy of trust.

### 1.1 Live pricing service foundation
Replace direct static ETH/USD usage with a reusable price service.

#### Build
Create:
- `shared/src/pricing/types.ts`
- `shared/src/pricing/token-map.ts`
- `scanner/src/feeds/price-service.ts`
- `scanner/src/feeds/oracle-connector.ts`
- optional fallback adapter preserving env fallback only in degraded mode

#### Requirements
- Canonical price quote type:
  - pair / symbol
  - numeric price
  - timestamp
  - source
  - freshness
  - confidence
- Expose methods for:
  - `getEthUsd()`
  - `getTokenUsd(token, chain)`
  - `getPairPrice(base, quote, chain?)`
  - `isFresh(key)`
  - `getConfidence(key)`
- All price consumers must stop importing the static `ETH_PRICE_USD` constant directly
- The old env-based value may remain only as explicit fallback in degraded mode

#### Change consumers
Update:
- `scanner/src/index.ts`
- `scanner/src/core/profitability.ts`
- `scanner/src/execution/tx-builder.ts`
- `scanner/src/execution/gas-estimator.ts` if gas cost USD uses ETH pricing
- `agent/src/discovery/liquidity-filter.ts`

### 1.2 Paper/live path unification
Keep the same route evaluation and tx-building path for paper and live.

#### Requirements
Paper mode must still:
- perform live route construction
- use live pricing service
- use real gas estimates
- build the full calldata that live would send
- compute deadline/minProfit exactly as live would
- log the final “would-have-submitted” tx payload metadata

Paper mode must not:
- sign
- broadcast
- wait for receipts as if a tx was submitted

### 1.3 Decision-quality logging
Log all meaningful outcomes, not only wins.

#### Add structured event classes
- route_detected
- route_rejected
- route_paper_accepted
- route_live_submitted
- route_live_reverted
- route_live_confirmed
- feed_degraded
- websocket_reconnected
- heartbeat_written
- db_write_failed
- risk_guardrail_blocked

#### Route-level fields
- chain
- route type
- route source: onchain_direct | triangular | oracle_staleness | future_crossrollup
- pair id
- pool addresses
- tokens
- flash amount
- expected gross profit
- expected net profit
- flash fee
- gas estimate
- gas price
- confidence
- freshness
- rejection reason(s)
- detection latency
- tx build latency

### 1.4 Explicit rejection reasons
Every rejected route should say why.

Standard rejection reason enum:
- stale_price
- low_confidence_price
- unpriced_token
- below_min_profit
- gas_estimate_unavailable
- simulation_incomplete
- unsupported_route_type
- route_latency_exceeded
- malformed_pool_state
- tx_build_failed
- system_paused
- guardrail_flash_size_exceeded

### 1.5 Health checks and uptime
Add watchdogs and health surfaces.

#### Requirements
- scanner heartbeat already exists; make it operationally useful
- add price service health
- add websocket freshness/last event timestamp
- add RPC latency snapshot
- add DB write success/failure status
- add “stuck loop” detection if no pool updates within expected windows
- expose a status summary the ops agent / Telegram can consume

### 1.6 PM2 and process hardening
Harden process config for 24/7 paper runs.

#### Additions
- jittered restart delay
- explicit max log size / rotation strategy
- health-aware restart guidance in docs
- separate logs for health vs trade events if practical
- ensure scanners remain `--paper` by default

### Acceptance for Phase 1
- no direct scanner business logic relies on static ETH price
- paper mode produces route-level logs with rejection reasons
- built tx metadata is logged for paper-approved routes
- Base paper scanner can run continuously and expose meaningful health
- if price service degrades, system surfaces it and either falls back explicitly or blocks routes

---

## Phase 2 — Observability and operator visibility
Goal: make failures visible fast and make data useful.

### 2.1 KPI instrumentation for paper quality
Add metrics that measure whether the paper system is honest.

#### New metrics
- opportunities_detected_per_hour
- opportunities_rejected_per_hour
- rejection_reason_distribution
- paper_accepted_per_hour
- avg_detection_latency_ms
- avg_tx_build_latency_ms
- avg_price_age_ms
- avg_rpc_latency_ms
- feed_uptime_pct
- websocket_reconnect_count
- db_write_failure_count

### 2.2 Telegram / alerting
Add operator-grade alerts.

#### Alert classes
- price feed stale
- no pool updates on active scanner
- RPC degradation
- repeated tx build failures
- DB write failures
- scanner restart loop
- heartbeat missing
- system paused

#### Daily summary should include
- paper accepted count
- rejection counts by top reason
- top route classes
- top pairs by expected EV
- feed health
- uptime

### 2.3 DB schema support
If needed, add a structured event or route_decisions table rather than overloading `trades`.

### Acceptance for Phase 2
- operator can identify within minutes whether the system is down, blind, or merely unprofitable
- daily summary explains what happened, not just a vanity count

---

## Phase 3 — Oracle/staleness signal integration
Goal: add a real edge without corrupting data quality.

### 3.1 Reference price ingestion
This phase should support the existing oracle/reference source and normalize it into the same price service.

#### Build
- `scanner/src/feeds/reference-connector.ts` or adapt `oracle-connector.ts`
- `scanner/src/feeds/price-aggregator.ts`
- `scanner/src/feeds/staleness-detector.ts`

#### Requirements
- normalize all incoming reference prices into a single quote model
- freshness threshold
- confidence scoring
- multiple-source reconciliation if more than one source exists
- explicit degraded mode when only fallback exists

### 3.2 Staleness detector
Compare trusted reference price versus on-chain pool price.

#### Build behavior
- on every reference update and every pool update, compute divergence
- enforce chain-specific thresholds
- produce `StalenessSignal`
- do not execute directly from the detector
- hand off to route-finder to convert into standard routes

### 3.3 Route finder integration
Add:
- `evaluateStalenessSignal(signal)` or equivalent route-construction method
- second-leg unwind pool selection
- route-source tagging as `oracle_staleness`

### 3.4 Scope gate
Only enable initially for:
- Base
- WETH/USDC
- paper mode
- high/medium confidence only, with stricter thresholds for larger simulated flash amounts

### Acceptance for Phase 3
- oracle/staleness routes are tagged and visible separately from on-chain direct routes
- all such routes respect freshness/confidence gates
- Base WETH/USDC paper data is being collected continuously

---

## Phase 4 — Execution realism hardening
Goal: stop overstating edge.

### 4.1 V3 realism
The repo memory explicitly says V3 simulation is not yet live-grade. Treat that as open until upgraded.

#### Requirements
Choose one:
1. fully upgrade V3 simulation to multi-tick for targeted pools
2. or keep live-grade paper metrics restricted to V2 / simpler pools until V3 is upgraded

Do not broaden live ambitions while keeping weak V3 assumptions hidden.

### 4.2 Dynamic gas realism
Move beyond static route-class gas assumptions when possible.

#### Requirements
- route-type-aware gas estimation
- use chain-specific and route-specific gas bands
- log expected vs observed gas when live begins

### 4.3 Expected-vs-realized drift framework
Before live scaling, paper and live observability must support comparison of:
- expected pnl
- actual pnl
- expected gas
- actual gas
- reason for drift

### Acceptance for Phase 4
- team can identify which route classes are honest and which are overstated
- V3 is either upgraded or explicitly quarantined from live readiness

---

## Phase 5 — Narrow live rollout
Goal: first real-money deployment with low regret.

### Hard constraints
- one chain
- one or two pair families
- tight flash caps
- confidence/freshness gates
- automatic pause on anomalies
- explicit human visibility

### Candidate initial slice
- Base
- WETH/USDC
- direct and/or oracle-staleness routes only
- no broad triangular/V3 expansion unless paper evidence supports it

### Live guardrails
- max flash amount by route family
- max tolerated price age
- confidence threshold
- min expected net profit floor above paper floor
- max daily loss / max revert count / kill switch
- circuit breaker if live realized pnl deviates materially from paper expectation

### Acceptance for Phase 5
- first live slice can be defended with evidence, not enthusiasm
- route family has clean logs, health visibility, and bounded downside

---

## Phase 6 — Scale only after proof
Goal: move toward the $300/day target without self-deception.

### Expansion order
1. more proven pairs on Base
2. then additional route families
3. then additional chains
4. then more complex features after the evidence says they matter

### Rules
- no scale decision without route-family EV evidence
- no chain expansion before uptime/alerting is mature
- no “compound faster” decisions without preserving kill-switch discipline

---

## Security and safety guardrails

### Required guardrails
- never trade from stale prices
- never auto-fallback silently from trusted pricing to guessed pricing
- no magic defaults for live mode
- explicit env validation for all required feeds and RPCs
- parameterized DB writes only
- bounded memory in registries and buffers
- exponential backoff with upper bounds
- timeouts on external calls
- scrub secrets from logs
- distinguish transport errors from logic errors
- fail closed when confidence is insufficient

### Live-only guardrails
- hard max flash amount
- hard daily loss cap
- hard revert-rate cap
- hard pause on repeated tx build or submission failures
- human-visible alert on any automatic pause

---

## Parallelism and agent allocation

## Core principle
Codex should retain the bulk of the build because the critical path runs through scanner fidelity, pricing, logging, route handling, and guardrails.

### Codex owns
- Phase 0 baseline
- Phase 1 scanner pricing service and paper/live path fidelity
- Phase 1 route logging and rejection reasons
- Phase 2 scanner observability plumbing
- Phase 3 staleness/oracle integration
- Phase 4 execution realism hardening in scanner
- Phase 5 live rollout guardrails and docs

### Gemini may assist only where useful
Gemini is helpful for ops/alerting/KPI surfaces, not for the critical scanner logic.
Suggested narrow ownership:
- Telegram alerts and operator summaries
- KPI extensions for rejection distributions and feed health
- DB/query surfaces for observability dashboards
- lifecycle/ops awareness of paper-vs-live route classes

### Opus should verify after every phase
Opus should act as phase gatekeeper:
- review diffs
- run tests/checklists
- confirm no imperative drift
- reject phases that optimize for speed but lower data quality
- update root phase status doc

---

## Work sequencing for maximum speed without lying

### Fastest trustworthy order
1. Phase 0 baseline
2. Phase 1 pricing service + production-faithful paper + rejection logging
3. Phase 2 health/alerting/metrics
4. run Base paper 24/7
5. Phase 3 oracle/staleness signal on Base WETH/USDC
6. Phase 4 execution realism hardening
7. narrow live rollout
8. scale only with evidence

This order is not “slow.” It is the fastest path that avoids collecting fast garbage.

---

## Deliverables to create at repo root

- `NEROFLASH_STATUS.md` — phase tracker, updated after each phase
- `NEROFLASH_ELITE_IMPLEMENTATION_PLAN.md` — this document
- `CODEX_BUILD_PROMPT.md`
- `GEMINI_SUPPORT_ASSIGNMENT.md` (optional support only)
- `OPUS_PHASE_CHECKS.md`

---

## Definition of success

The next meaningful success condition is not “feature complete.” It is:

**Base paper trading runs continuously in production-like conditions, using live pricing, explicit guardrails, real route construction, route rejection logging, and actionable health alerts — producing trustworthy data that can justify a narrow live rollout.**

Everything else is downstream of that.
