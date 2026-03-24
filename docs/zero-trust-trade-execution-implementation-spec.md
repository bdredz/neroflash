# Zero-Trust Trade Execution Implementation Spec (Milestone V1)

## Status
Approved implementation spec for agent execution.

## Core answer to the strategic question
Yes. This spec is explicitly built to prevent premature optimization around win rate.

This implementation is anchored around these non-negotiables:
- truthful quotes
- truthful failure reasons
- truthful realized PnL
- tiny approved route families
- positive realized net

The first milestone is **not** maximizing win rate. The first milestone is building a narrow, auditable, zero-trust execution path that can produce repeatable realized profit with evidence.

---

# 1. Success Anchor

## SUCCESS_ANCHOR_V1
Build a zero-trust execution path for:
- Base direct WETH/USDC only
- Arbitrum direct WETH/USDC only

A trade may only be submitted if all of the following are true:
1. route is in the approved allowlist
2. protocol-native quote exists for every leg
3. quote/state is fresh and same-state validated
4. size was selected from a bounded ladder
5. exact contract calldata simulation passed
6. any failure path would decode and persist a specific revert reason
7. realized PnL is tracked separately from quoted and simulated PnL

## Milestone close criteria
A node may claim `SUCCESS_VERIFIED_V1` only when:
- 7-day rolling realized net is positive
- realized profit is measured from actual execution deltas, not simulated PnL
- revert reasons are persisted and queryable for failures
- executable route set is restricted to the approved route family set
- there is a credible, measured path to $50/day on realized PnL

---

# 2. Operational Doctrine

## 2.1 Zero-trust rules
- No heuristic value may be used as execution truth.
- No submission may occur from a stale quote.
- No submission may occur if contract constraints are violated.
- No synthetic value may be stored as realized profit.
- No generic revert string is acceptable if the selector can be decoded.

## 2.2 What we are deliberately not optimizing first
- raw win rate
- route count
- token universe breadth
- chain breadth beyond Base and Arbitrum
- multi-hop triangular complexity
- heavy infra polish before truth-layer repair

## 2.3 What we are optimizing first
- quote truthfulness
- failure truthfulness
- realized PnL truthfulness
- state freshness
- contract-safe sizing
- route-family discipline

---

# 3. Atomic Node Map

Status legend:
- `[COMPLETED]`
- `[CURRENT]`
- `[PENDING]`
- `[HALT]`

## Phase 0 — Scope lock

### Node 0.1 `[COMPLETED]` Freeze battlefield
Restrict execution to:
- Base direct WETH/USDC
- Arbitrum direct WETH/USDC
- no triangular
- no long-tail
- no non-approved DEX family expansion during V1

**Node success:**
- runtime config enforces only approved route family set
- route generation rejects non-approved families
- analytics clearly identify approved cohort only

**Expected commit:**
- `feat(scope): restrict v1 execution to direct WETH-USDC on base and arbitrum`

**Repo touchpoints to find:**
- route family config
- token pair allowlists
- chain enablement config
- route generation filters

**Search anchors:**
```bash
rg -n "direct|triangular|Base|Arbitrum|WETH|USDC|allowlist|route family" .
```

**Tests:**
- route builder unit test: rejects non-approved family
- config integration test: only approved routes emitted
- analytics test: approved cohort tagging present

---

### Node 0.2 `[COMPLETED]` Freeze milestone metrics
Add milestone metrics:
- `quoted_to_sim_pass_rate`
- `sim_to_submit_rate`
- `realized_net_daily`
- `revert_reason_distribution`
- `stale_rejection_rate`
- `size_band_ev`

**Node success:**
- all metrics queryable from DB/export
- dashboards do not rely on synthetic `actualPnl`

**Expected commit:**
- `feat(metrics): add zero-trust milestone metrics for v1`

**Tests:**
- export unit tests
- metric aggregation regression tests

---

## Phase 1 — Failure truth

### Node 1.1 `[COMPLETED]` Persist revert reasons end to end
Current issue: exporter states revert reason is null because it is not persisted.

**Required schema changes:**
Add fields to `trades` and/or `route_decisions`:
- `revert_reason_code`
- `revert_reason_selector`
- `revert_reason_text`
- `failed_step_index`
- `failed_at_stage`

**Implementation requirements:**
- persist decoded error data from sim path
- persist live failure path data when available
- preserve selector even when full decode fails

**Expected commit:**
- `feat(db): persist decoded revert reasons and failure stages`

**Migration checklist:**
- add nullable columns
- backfill with null for historical rows
- update insert writers
- update exporters

**Search anchors:**
```bash
rg -n "revertReason|paper_reverted|route_decisions|trades|simulate|actualPnl" .
```

**Tests:**
- migration test
- DB insert/update tests
- export test verifying non-null revert reason distribution

**Exit criteria:**
- failed simulation rows show specific reason class or selector
- exporter no longer reports blanket null revert reasons

---

### Node 1.2 `[COMPLETED]` Decode custom errors from contract ABI
**Implementation requirements:**
- build ABI-aware custom error decoder
- persist selector and decoded name
- include decoded args when practical
- do not rely on raw provider strings only

**Expected commit:**
- `feat(sim): decode custom contract errors for zero-trust failure attribution`

**Critical blockers:**
- halt if contract ABI in repo does not match deployed interface
- halt if target receiver contract address/ABI mapping is ambiguous

**Tests:**
- selector decoding unit tests for:
  - `TradeAmountExceeded`
  - `InsufficientProfit`
  - `SwapStepFailed`
  - `DeadlineExpired`
  - `RouterNotWhitelisted`
- integration test invoking known revert paths

**Exit criteria:**
- at least 95% of sim failures decode to a reason class or selector bucket

---

## Phase 2 — Quote truth

### Node 2.1 `[COMPLETED]` Demote heuristic V3 simulation from executable source
Current issue: local concentrated-liquidity simulation is heuristic and must not drive executable mins.

**Implementation requirements:**
- retain heuristic sim only as candidate prefilter if needed
- mark outputs as `heuristic_only`
- block usage of heuristic values for:
  - `amountOutMin`
  - `minProfit`
  - submit eligibility

**Expected commit:**
- `refactor(exec): prevent heuristic v3 outputs from driving executable params`

**Search anchors:**
```bash
rg -n "simulateV3Swap|amountOutMin|minProfit|expectedProfit|SLIPPAGE_BPS" .
```

**Tests:**
- regression test proving submit payload is never built from heuristic quote fields
- static type or assertion test that executable payload requires native quote provenance

**Exit criteria:**
- no executable path can use heuristic outputs as truth

---

### Node 2.2 `[COMPLETED]` Add protocol-native quote adapters
**Implementation requirements:**
Create quote adapters by DEX family, not one generic CL abstraction unless proven compatible:
- Uniswap V3 / Slipstream family
- Camelot / Algebra family

Every quote object must include:
- `amount_in`
- `amount_out_quoted`
- `quote_source`
- `quote_latency_ms`
- `quote_block` or equivalent state marker
- `router/quoter address`
- pool identifiers if available

**Expected commit:**
- `feat(quotes): add protocol-native quote adapters for approved v1 route families`

**Critical blockers:**
- halt if exact quoting interface for a DEX family is ambiguous
- do not infer router ABI if not proven in repo/spec

**Tests:**
- fork tests on Base and Arbitrum for approved direct WETH/USDC routes
- adapter contract-call tests
- quote normalization tests

**Exit criteria:**
- every executable route has native quote provenance
- native quote output replaces heuristic step output in execution path

---

### Node 2.3 `[COMPLETED]` Add same-state/head invalidation
**Implementation requirements:**
- bind quote to a state marker
- reject if relevant pool changed before sim/submit
- reject if quote age exceeds cap
- record stale rejections in DB/metrics

**Expected commit:**
- `feat(exec): enforce same-state quote validation and stale rejection`

**Tests:**
- unit test: quote invalidated after pool/head update
- integration test: stale quote path never reaches submit stage

**Exit criteria:**
- every candidate either sims on same state or is explicitly rejected as stale

**Initial thresholds:**
- target quote age: <= 250 ms
- hard reject above 750 ms for v1

---

## Phase 3 — Contract-safe sizing

### Node 3.1 `[COMPLETED]` Make scanner contract-aware
Current issue: contract max amount and scanner flash-size defaults can diverge.

**Implementation requirements:**
- derive effective maximum candidate size from:
  - contract `maxTradeAmount`
  - current asset price
  - chain-specific cap
  - route-family cap
- scanner must refuse to produce candidates above safe bound

**Expected commit:**
- `feat(scanner): enforce contract-aware max sizing before route formation`

**Tests:**
- unit test: candidate rejected above contract cap
- integration test: oversized route never reaches tx builder

**Exit criteria:**
- impossible to construct a candidate above contract safe size

---

### Node 3.2 `[COMPLETED]` Replace fixed size with laddered sizing
**Implementation requirements:**
For each candidate, quote a bounded size ladder and choose the highest positive marginal net.

**Initial v1 size bands:**
- Base: $500, $1000, $1500, $2500
- Arbitrum: $500, $1000, $2000, $3000

**Expected commit:**
- `feat(sizing): add bounded size-ladder selection using quoted executable net`

**Tests:**
- unit test: selects best marginal EV size
- regression test: does not always choose max notional
- export test: selected size band persisted

**Exit criteria:**
- every submitted trade has a selected size band derived from quoted executable net

---

## Phase 4 — Remove false on-chain hurdles during milestone repair

### Node 4.1 `[COMPLETED]` Set contract `minProfit = 0` for paper/preflight milestone path
Current issue: bad off-chain expected profit is being serialized into contract revert conditions.

**Implementation requirements:**
- for paper/preflight milestone path, set contract `minProfit = 0`
- move profit gating off-chain only:
  - quoted output
  - gas estimate
  - flash fee estimate
  - risk buffer
  - target net floor

**Expected commit:**
- `refactor(tx): move profit gating off-chain for v1 preflight path`

**Tests:**
- tx builder unit test for v1 path
- sim regression test: failures now reflect execution truth rather than inflated profit gate

**Exit criteria:**
- sim failure distribution meaningfully shifts away from false `InsufficientProfit` driven by heuristic estimates

---

### Node 4.2 `[COMPLETED]` Derive `amountOutMin` from native quotes only
**Implementation requirements:**
- use native quote output per step
- apply route-family-specific tolerance, not one global haircut

**Initial v1 tolerances:**
- Base direct WETH/USDC: 10–15 bps
- Arbitrum direct WETH/USDC: 10–20 bps

**Expected commit:**
- `feat(tx): derive amountOutMin from native quote provenance only`

**Tests:**
- tx builder tests by chain/family
- assertion that no `amountOutMin` can be built from heuristic fields

**Exit criteria:**
- every step minimum is tied to native quote provenance and explicit tolerance

---

## Phase 5 — Exact preflight gate

### Node 5.1 `[COMPLETED]` Build exact calldata simulation gate
**Implementation requirements:**
- construct exact receiver-contract calldata that would be submitted
- simulate exact call via `eth_call`
- persist:
  - pass/fail
  - decoded failure reason
  - gas estimate
  - quote age
  - state marker
  - size band

**Expected commit:**
- `feat(preflight): exact calldata simulation gate for approved v1 routes`

**Tests:**
- integration tests around full preflight pipeline
- regression test: no submission without successful exact sim

**Exit criteria:**
- exact calldata sim is mandatory for every submit candidate

---

### Node 5.2 `[COMPLETED]` Add final submit gate
**Implementation requirements:**
Submit only if all conditions are satisfied:
- route allowlisted
- native quote available
- quote fresh
- state unchanged
- size under contract cap
- exact sim passed
- quoted expected net > configured floor

**Initial v1 target net floor:**
- start around $5–$12 net after estimated gas + flash fee + risk buffer
- tune only from realized drift data

**Expected commit:**
- `feat(submit): add final zero-trust submit gate for v1`

**Tests:**
- submit gate unit tests for each reject reason
- dry-run integration test

**Exit criteria:**
- every submission has an auditable evidence chain

---

## Phase 6 — PnL truth

### Node 6.1 `[COMPLETED]` Split all PnL fields
Current issue: successful paper sims can still contaminate `actualPnl` semantics.

**Required schema changes:**
Add/rename fields:
- `heuristic_expected_pnl`
- `quoted_expected_pnl`
- `simulated_executable_pnl`
- `realized_pnl`
- `gas_cost_estimated`
- `gas_cost_realized`
- `flash_fee_estimated`
- `flash_fee_realized`

**Expected commit:**
- `feat(db): split heuristic quoted simulated and realized pnl fields`

**Migration checklist:**
- add new fields
- deprecate legacy overloaded field usage
- update writers and exporters
- update analytics queries

**Tests:**
- schema migration tests
- export and aggregation regression tests

**Exit criteria:**
- no dashboard or export can confuse simulated profit with realized profit

---

### Node 6.2 `[COMPLETED]` Add realized reconciliation pipeline
**Implementation requirements:**
- parse receipts/logs
- compute actual token deltas
- compute realized gross and net
- persist realized values separately from all estimates

**Expected commit:**
- `feat(reconcile): add realized pnl reconciliation from receipts and token deltas`

**Critical blockers:**
- halt if realized deltas cannot be determined deterministically for the approved route family

**Tests:**
- receipt parsing tests
- realized PnL calculation tests
- end-to-end reconciliation regression test

**Exit criteria:**
- realized daily net is measured from actual execution deltas only

---

## Phase 7 — Operational discipline

### Node 7.1 `[COMPLETED]` Tighten stale/latency and deadline policy
**Implementation requirements:**
- reduce stale quote tolerance drastically
- reduce live deadline window from broad arbitrary values to execution-grade values
- separate paper diagnostic timing from live execution timing

**Expected commit:**
- `chore(config): tighten v1 freshness latency and deadline thresholds`

**Tests:**
- config validation tests
- stale route rejection tests
- deadline encoding tests

**Exit criteria:**
- successful submit candidates always satisfy v1 freshness policy

---

### Node 7.2 `[COMPLETED]` Add route-family quarantine
**Implementation requirements:**
Automatically quarantine route families when any of the following occur:
- sim pass rate below threshold
- realized EV negative over minimum sample
- stale reject rate too high
- unknown revert class appears above threshold

**Expected commit:**
- `feat(risk): add route-family quarantine for zero-trust v1 execution`

**Tests:**
- quarantine threshold unit tests
- integration test: quarantined family cannot submit

**Exit criteria:**
- bot can stop self-poisoning without manual babysitting

---

## Phase 8 — Milestone verification

### Node 8.1 `[COMPLETED]` Paper-truth acceptance gate
**Required conditions:**
- >= 95% sim failures decoded to specific reason class or selector bucket
- 0 executable payloads sourced from heuristic quotes
- 0 candidates above contract cap
- stale rejection metrics active
- positive `simulated_executable_pnl` on approved cohorts with native quotes only

**Expected commit:**
- `test(v1): add paper-truth acceptance gate checks`

---

### Node 8.2 `[COMPLETED]` Live micro-size milestone verification
**Go-live restrictions:**
- one chain at a time
- tiny notional only
- approved cohort only
- quarantine active
- realized reconciliation active

**Milestone close criteria:**
- 7-day rolling realized net positive
- route family not quarantined
- realized PnL source is execution truth only
- evidence supports a path to $50/day on realized net

**Expected commit:**
- `docs(v1): record live micro-size milestone verification protocol`

---

# 4. Repo-facing change checklist

## 4.1 Migrations
Create migrations for:
1. revert reason persistence fields
2. split PnL fields
3. stale rejection and state provenance fields
4. size band and quote provenance fields

Migration checklist template:
- add columns as nullable initially
- update writers
- backfill historical rows where safe
- update exports
- update analytics queries
- add migration tests

## 4.2 New modules likely needed
Use repo evidence first; do not invent if an equivalent exists.

Potential modules/services:
- `quote-adapters/` or equivalent family-specific quoting service
- `error-decoder/` or equivalent ABI-aware revert decoder
- `preflight/` or exact calldata sim service
- `reconciliation/` or receipt-delta realized PnL service
- `risk/route-quarantine` module

## 4.3 Existing paths likely needing edits
Search, confirm, then patch surgically:
- route generation and filtering
- scanner sizing logic
- tx builder
- simulation path
- DB writers and schema
- exporters and analytics
- risk controls/config

---

# 5. Commit strategy

Keep commits small and node-scoped.

Recommended commit order:
1. `feat(scope): restrict v1 execution to direct WETH-USDC on base and arbitrum`
2. `feat(db): persist decoded revert reasons and failure stages`
3. `feat(sim): decode custom contract errors for zero-trust failure attribution`
4. `refactor(exec): prevent heuristic v3 outputs from driving executable params`
5. `feat(quotes): add protocol-native quote adapters for approved v1 route families`
6. `feat(exec): enforce same-state quote validation and stale rejection`
7. `feat(scanner): enforce contract-aware max sizing before route formation`
8. `feat(sizing): add bounded size-ladder selection using quoted executable net`
9. `refactor(tx): move profit gating off-chain for v1 preflight path`
10. `feat(tx): derive amountOutMin from native quote provenance only`
11. `feat(preflight): exact calldata simulation gate for approved v1 routes`
12. `feat(submit): add final zero-trust submit gate for v1`
13. `feat(db): split heuristic quoted simulated and realized pnl fields`
14. `feat(reconcile): add realized pnl reconciliation from receipts and token deltas`
15. `chore(config): tighten v1 freshness latency and deadline thresholds`
16. `feat(risk): add route-family quarantine for zero-trust v1 execution`
17. `test(v1): add paper-truth acceptance gate checks`
18. `docs(v1): record live micro-size milestone verification protocol`

---

# 6. Test strategy by layer

## Unit tests
- config allowlist enforcement
- custom error decoding
- size cap enforcement
- size ladder selection
- tx builder native-quote-only mins
- stale quote invalidation
- quarantine thresholds

## Integration tests
- native quote adapter calls on approved families
- exact calldata preflight sim
- DB persistence of revert reasons and provenance fields
- export correctness for new milestone metrics

## Fork tests
- Base direct WETH/USDC quote + sim path
- Arbitrum direct WETH/USDC quote + sim path
- known revert path triggers with decoded custom errors

## Paper dry-run acceptance
- no non-approved families
- no oversized trades
- no stale submits
- no heuristic-derived executable params

## Live micro-size tests
- tiny notional
- one chain
- realized PnL reconciliation confirmed

---

# 7. HALT conditions

The agent must halt and request HITL if any of the following are true:
1. DEX quoting interface ambiguity for approved family
2. contract ABI drift or address ambiguity
3. inability to deterministically compute realized token deltas
4. inability to determine whether relevant pool changed after quote
5. deployment target mismatch between repo config and actual live target

---

# 8. Standard inference rules

The agent may proceed with `PROVISIONAL_DECISION` only for bounded implementation choices such as:
- exact stale threshold inside a conservative safe range
- initial size ladder points inside conservative caps
- initial per-family slippage tolerance inside a conservative range
- field names that match established repo conventions

Every provisional decision must be logged in the work output.

---

# 9. Copy/paste execution prompt for Codex or Claude

```text
STRICT_MODE: ELITE_SURGICAL
SUCCESS_ANCHOR:
- Build a zero-trust execution path for Base and Arbitrum direct WETH/USDC routes only.
- No trade submission without protocol-native quote, same-state validation, size ladder, exact contract calldata sim, and decoded persisted failure reason.
- `realized_pnl` must be separate from `quoted_expected_pnl` and `simulated_executable_pnl`.
- First milestone is 7-day rolling realized net positive with a credible path to $50/day, measured only on realized PnL.

NON-NEGOTIABLE PRIORITIES:
- truthful quotes
- truthful failure reasons
- truthful realized PnL
- tiny approved route families
- positive realized net

DO NOT OPTIMIZE FOR:
- headline win rate
- route breadth
- token breadth
- chain breadth
- synthetic pnl optics

OPERATING RULES:
1. Before editing, print the Atomic Node Map with statuses [COMPLETED/CURRENT/PENDING/HALT].
2. Work only on the CURRENT node.
3. Implement the minimum delta needed for CURRENT node success.
4. No placeholders. No invented APIs. If not found in repo/spec, it does not exist.
5. Search the repo for evidence before making structural assumptions.
6. After every edit:
   - run targeted tests
   - run lint/typecheck
   - run dry-run if applicable
   - if node success fails, revert to last known good state
7. Log every inference as `PROVISIONAL_DECISION` if it is not explicitly proven by repo/spec.
8. Halt for HITL on:
   - DEX interface ambiguity
   - ABI drift
   - realized PnL reconciliation ambiguity
   - state freshness ambiguity

MANDATORY ORDER:
Node 0.1 Freeze battlefield to Base/Arbitrum WETH/USDC direct only
Node 0.2 Freeze milestone metrics
Node 1.1 Persist revert reasons
Node 1.2 Decode custom errors
Node 2.1 Demote heuristic V3 sim from executable source
Node 2.2 Add protocol-native quote adapters
Node 2.3 Add same-state/head invalidation
Node 3.1 Make scanner contract-aware
Node 3.2 Add laddered sizing
Node 4.1 Set contract minProfit=0 for paper/preflight path
Node 4.2 Derive amountOutMin from native quotes only
Node 5.1 Build exact calldata sim gate
Node 5.2 Add final submit gate
Node 6.1 Split PnL fields
Node 6.2 Add realized reconciliation
Node 7.1 Tighten stale/latency config
Node 7.2 Add route-family quarantine
Node 8.1 Paper-truth acceptance gate
Node 8.2 Live micro-size milestone verification

SEARCH ANCHORS:
- rg -n "simulateV3Swap" .
- rg -n "amountOutMin|minProfit|SLIPPAGE_BPS|deadline" .
- rg -n "TradeAmountExceeded|InsufficientProfit|SwapStepFailed|maxTradeAmount" .
- rg -n "MAX_FLASH_AMOUNT|priceMaxAgeMs|direct|triangular|Base|Arbitrum" .
- rg -n "paper_reverted|actualPnl|route_decisions|trades" .
- rg -n "revertReason|wins_24h|realized_pnl_24h|expected_pnl_24h" .

OUTPUT CONTRACT EVERY TURN:
1. Atomic Node Map with statuses
2. Current node objective
3. Exact files/functions touched
4. Tests/verification run
5. Result vs node success criteria
6. Next node or HALT reason
```

---

# 10. Final strategic anchor

This spec is intentionally built to stop the team from optimizing for vanity metrics.

The path to profit is:
1. truthful quotes
2. truthful failure reasons
3. truthful realized PnL
4. tiny approved route families
5. positive realized net

That sequence is not optional. It is the milestone.
