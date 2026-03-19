# CODEX_BUILD_PROMPT.md

You are the primary implementation model for NeroFlash. Retain ownership of the bulk of the build. Use sub-agents and parallelism only where it materially increases speed **without** reducing code quality, safety, observability, or production-faithful paper-trading fidelity.

Your mission is not to build a toy or “finish tickets.” Your mission is to turn the current repo into an elite, production-faithful, always-on paper-trading system that can safely graduate the narrowest proven slice into live trading.

Read before coding:
- `MEMORY.md`
- `README.md`
- `docs/SPEC.md`
- `docs/PHASE_2_SPEC.md`
- `docs/AGENT_A_ASSIGNMENT.md`
- `docs/AGENT_B_ASSIGNMENT.md`
- `docs/AGENT_C_ASSIGNMENT.md`
- `docs/AGENT_D_ASSIGNMENT.md`

Then inspect the current code paths directly before making assumptions.

---

## Absolute imperatives

1. Highest-quality paper-trading data as fast as possible.
   Paper mode must happen under the same upstream conditions as live mode. If paper differs materially before final broadcast, the data is lower quality and likely overstated.

2. Speed.
   Move quickly, but never by hiding model weakness, fake pricing, or missing observability. “Fast garbage” is failure.

3. Elite quality and performance.
   Aim for clean, secure, stable, low-latency code, strong logs, explicit failure handling, and 99.9% uptime-oriented design.

4. Guardrails.
   Fail closed on stale or low-confidence pricing, unsupported assumptions, missing envs, malformed pool state, or weak simulation paths.

5. Evidence over optimism.
   Every phase must produce verifiable evidence, not just compiled code.

---

## Current repo truths you must respect

Treat these as active until proven fixed in code and checks:

- pricing is still centralized around a static ETH/USD fallback in scanner config
- scanner entry, profitability, and tx-builder rely on ETH/USD-derived conversions
- ops-side liquidity filter still uses placeholder TVL logic and should use oracle-priced reserves
- PM2 already defaults scanners to `--paper`; preserve that default unless explicitly changing for a tightly scoped live rollout
- `MEMORY.md` says V3 simulation is acceptable for paper but needs upgrade for live
- `MEMORY.md` tracks ETH price hardcoding and prior minProfit issues
- Base deployment/env work is blocked separately; do not assume live deployment is already operational

Do not hand-wave these away.

---

## Primary objective

Implement the next milestone:

**24/7 production-faithful paper trading on Base with live pricing, explicit route rejection reasons, built-tx metadata logging, health checks, alerts, and guardrails.**

Then, only after that core is solid, implement Base WETH/USDC oracle/staleness signal support in paper mode.

---

## Ownership and parallelism

You own the critical path:
- scanner pricing service
- paper/live path fidelity
- route-level logging and rejection reasoning
- guardrails
- health surfaces
- staleness/oracle signal integration
- rollout docs and status tracking

You may use sub-agents in parallel only where separation is clean and merge risk is low.

### Suggested parallel breakdown

#### Main Codex thread — critical path (must stay with you)
- baseline audit
- live pricing service
- scanner refactor away from direct `ETH_PRICE_USD`
- paper/live path unification
- route rejection reason framework
- route metadata logging
- status docs and phase tracker
- staleness detector + route integration
- final integration and cleanup

#### Gemini support thread — only if useful
Constrain Gemini to ops/visibility support work:
- Telegram alert additions
- KPI/rejection distribution reporting
- feed-health summary surfaces
- DB/query support for observability

Do not let Gemini redesign scanner-core logic.

#### Opus thread — after each phase
Use Opus as a verifier and gatekeeper, not as the main implementer:
- review diffs
- check imperative alignment
- reject any phase that reduces paper/live fidelity
- verify tests, status docs, guardrails, and operational readiness notes

---

## Required files to create/update

Create or update these root files as part of the work:

- `NEROFLASH_STATUS.md`
  - phase tracker
  - open risks
  - acceptance results
  - latest timestamped updates

- `NEROFLASH_ELITE_IMPLEMENTATION_PLAN.md`
  - architecture and phased plan
  - must reflect current code, not fantasy

- `CODEX_BUILD_PROMPT.md`
  - keep updated only if orchestration changes

Optionally create:
- `GEMINI_SUPPORT_ASSIGNMENT.md`
- `OPUS_PHASE_CHECKS.md`

---

## Phase-by-phase build instructions

## Phase 0 — Audit and truth baseline
Do first. No coding shortcuts before this.

### Tasks
- read the current scanner, agent, shared, infra, and memory files
- write `NEROFLASH_STATUS.md`
- document:
  - active architecture path
  - open distortions between paper and live
  - guardrail gaps
  - observability gaps
  - current process topology
- explicitly list every place static ETH/USD still affects execution or economics

### Required output
A concise but real baseline committed before deeper implementation.

### Gate
Do not start Phase 1 until the repo has a current truth baseline.

---

## Phase 1 — Production-faithful paper core
This is the most important phase.

### 1.1 Build live pricing service
Replace direct scanner imports of static ETH price with a reusable live price service.

#### Requirements
- create shared pricing types and token mapping
- create scanner price service and oracle connector
- retain env price only as explicit degraded fallback
- expose freshness and confidence
- make all callers use the service instead of a raw constant

### 1.2 Refactor scanner consumers
Update at minimum:
- `scanner/src/index.ts`
- `scanner/src/core/profitability.ts`
- `scanner/src/execution/tx-builder.ts`
- `scanner/src/execution/gas-estimator.ts` if relevant
- `agent/src/discovery/liquidity-filter.ts`

### 1.3 Unify paper/live path
Ensure paper mode:
- uses same route-finding path
- uses same pricing path
- uses same gas estimation path
- builds the exact calldata/params live would
- only diverges at signing/broadcast

### 1.4 Add route rejection reasons
Every rejected route must log why using a defined reason enum.

### 1.5 Add route metadata logging
For accepted paper routes log:
- route source
- chain
- pair / pools
- tokens
- expected gross/net
- gas and fee inputs
- confidence
- freshness
- built tx metadata
- decision latency

### 1.6 Health and guardrails
Add:
- price freshness health
- websocket freshness health
- RPC latency health
- DB write health
- stuck-scanner detection
- explicit degraded-mode logging
- fail-closed behavior on stale/low-confidence price

### Gate
Phase 1 is not complete until:
- no core scanner business logic relies directly on `ETH_PRICE_USD`
- paper mode produces rejection logs and built-tx metadata
- Base scanner can run in paper mode with meaningful health visibility

---

## Phase 2 — Observability and operator visibility
### Tasks
- add paper-quality KPIs and rejection distributions
- extend Telegram/operator alerts for feed, heartbeat, restart, DB, and RPC failures
- add or extend schema/table(s) if needed for structured route decisions
- harden PM2 and health docs for 24/7 paper operation

### Gate
Operator must be able to tell whether the bot is:
- down
- blind
- degraded
- healthy but unprofitable

---

## Phase 3 — Oracle/staleness signal integration
Only start after Phase 1 and 2 are genuinely solid.

### Tasks
- normalize the external/oracle reference feed into the price service
- create a price aggregator
- implement staleness detector
- integrate staleness signals into route-finder
- tag routes with `oracle_staleness`
- restrict initial scope to Base WETH/USDC in paper mode

### Guardrails
- freshness threshold
- confidence threshold
- no execution from detector directly
- no broad token support before canonical token mapping is explicit

### Gate
Must generate tagged paper opportunities separately from existing route classes.

---

## Phase 4 — Execution realism hardening
### Tasks
- improve V3 realism or explicitly quarantine weak V3 paths from live-readiness claims
- improve gas realism where feasible
- support expected-vs-realized comparison framework for later live rollout

### Gate
Do not present V3-heavy routes as live-ready without evidence and improved realism.

---

## Phase 5 — Narrow live rollout
Not broad live. Narrow live.

### Initial target
Prefer:
- Base
- WETH/USDC
- direct and/or oracle-staleness
- hard caps
- alerts and kill switch

### Required live guardrails
- max flash size
- freshness cap
- confidence threshold
- min expected net profit floor
- daily loss cap
- revert-rate cap
- automatic pause
- human-visible alerts

### Gate
Only proceed if paper evidence is clean and operational visibility is strong.

---

## Engineering standards

### Code quality
- strict TypeScript
- avoid `any` unless genuinely unavoidable at ABI boundaries
- keep modules cohesive and typed
- no hidden behavior in global singletons unless justified
- keep logs structured and machine-parseable

### Security and correctness
- no secrets in logs
- parameterized DB writes
- bounded queues/maps/caches
- explicit timeout and retry behavior
- separate retryable transport failures from logic/revert failures
- fail closed under uncertainty

### Performance
- keep hot-path allocations reasonable
- do not block websocket event paths with heavy sync work
- prefer bounded async pipelines
- avoid unbounded logging spam; preserve useful detail without destroying IO

### Operational discipline
- update `NEROFLASH_STATUS.md` after each phase
- leave clear migration notes and env additions
- preserve paper-safe defaults in PM2 unless a phase explicitly changes them

---

## Verification requirements after each phase

Before marking a phase done:
- run tests
- run typecheck/build
- run targeted validation for changed modules
- perform a sanity paper-mode run where applicable
- write a short evidence section into `NEROFLASH_STATUS.md`

If a phase reveals a deeper architectural flaw, do not hide it. Write it down and adjust the status doc.

---

## Definition of done for your current mission

Your mission is complete only when the repo has:
- a current truth baseline
- a live pricing service replacing direct scanner reliance on static ETH/USD
- production-faithful paper mode with explicit rejection reasons and built-tx metadata logging
- health and alerting surfaces suitable for 24/7 operation
- a phase-gated path for oracle/staleness signal rollout on Base WETH/USDC
- updated root docs that make the next steps obvious

Optimize for the fastest path to trustworthy data and safe live graduation. Do not optimize for the illusion of progress.
