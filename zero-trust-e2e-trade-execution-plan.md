# Zero-Trust E2E Trade Execution Plan

> Controlling execution plan for Stage 1 zero-trust paper mode.
> STRICT_MODE: ELITE_SURGICAL

## Success Anchor

- Truthful quotes
- Truthful failure reasons
- Truthful realized PnL
- Tiny approved route families
- Positive realized net
- No synthetic paper truth contamination
- Full visibility into why native quote provenance remains at 0%

## Execution Nodes

### Node A1: Remove paper actualPnl contamination [COMPLETED]
- Paper mode: actualPnl = 0 always (WRITE PATH VERIFIED)
- Audit downstream consumers still reading actualPnl
- Replace with simulatedExecutablePnl for paper, realizedPnl for live
- Regression tests

### Node A2: Instrument size ladder at info level [HALT]
- Per-band logging: chain, route family, DEX, band USD, quote result, output, profit, reason
- Deployed code now includes: routeType, routeSource, routeFamily, routerAddresses, quoteAttempted
- Live post-restart runtime sees active pairs, but `directProfitable=0` and `totalRoutes=0` on Base + Arbitrum
- Fresh runtime band-event evidence is still required before A5

### Node A3: Verify active quoter config (Base + Arbitrum) [COMPLETED]
- Router address, DEX type, quoter family, quoter address, ABI match
- Prioritize Camelot/Algebra on Arbitrum, Base misparse family

### Node A4: Fix Base revert decoding [COMPLETED]
- Decode actual Base sim failures
- Prevent execute() selector misparse
- Test coverage

### Node A4.5: Diagnose pre-ladder route admission [COMPLETED]
- Added `pre_ladder_direct_rejected` and `pre_ladder_native_audit`
- Fresh live runtime shows both Base and Arbitrum direct candidates are rejected on `secondOutput <= flashAmount`
- Bounded paper-only native spot checks confirm the same negative sign on sampled near-zero rejects
- Classification: `TRUE_NO_EDGE_PRE_LADDER`

### Node A5: Bounded paper-only economics tuning [CURRENT]
- Objective: truthfully re-enter the execution funnel without widening live scope or lowering safety gates
- Current bottleneck: `TRUE_NO_EDGE_PRE_LADDER`
- Active experiment lanes:
  - Lane 1: paper-only flash amount / size tuning that can actually affect pre-ladder admission
  - Lane 2: paper-only post-admission economics tuning only after routes survive admission
  - Lane 3: minimal pair-universe expansion only if lanes 1-2 fail

## RECONCILED_A5_SUCCESS_CRITERIA

Status: active  
Owner: execution-agent  
Last Updated: 2026-03-24  
Scope: A5 economics unlock under zero-trust E2E trade execution  
Stage: stage-1-paper  
Source of Truth: repo code + live runtime evidence + KB diagnostics

### A5 Definition

A5 is the bounded paper-only economics tuning node that follows A4.5.

A4.5 proved the current live blocker is `TRUE_NO_EDGE_PRE_LADDER`:
- scanners healthy
- active pairs present
- direct routes rejected pre-ladder
- no fresh size-ladder events
- sampled rejected pairs negative under heuristic and native spot checks

Therefore A5 is not quote-plumbing repair and not live progression.
A5 is a tightly controlled paper-only experiment to determine whether economics changes can re-enter the truthful execution funnel.

### A5 Objective

Produce a truthful paper cohort that reaches:
1. route admitted past pre-ladder gate
2. size ladder executed
3. native quote provenance assigned on at least some candidates
4. exact calldata simulation attempted
5. evidence recorded without synthetic contamination

### Non-Negotiable Zero-Trust Constraints

- paper only
- no widening scope broadly
- no lowering live safety gates
- no heuristic-derived live execution path
- no paper `actualPnl` contamination
- all findings must be evidence-backed in KB docs
- one variable changed at a time

### Allowed A5 Experiment Lanes

1. Size-band / flash-amount tuning that affects pre-ladder admission
2. Paper-only economics assumption tuning after admission is unlocked
3. Minimal pair-universe expansion only if 1 and 2 fail

### A5 Pass Criteria

A5 passes only if a bounded paper experiment produces all of the following:
- routes reach `size_ladder_band` / `size_ladder_result`
- native quote provenance appears on a non-zero candidate cohort
- at least one sim-passed paper cohort exists
- zero-trust telemetry remains clean:
  - paper `actualPnl = 0`
  - `simulatedExecutablePnl` carries paper result
  - `realizedPnl` remains live-only truth
  - decoded failure reasons persist
  - no mixed synthetic/live PnL reporting
- KB evidence updated for each experiment

### A5 Does Not Require

- live trading
- realized profit
- 100 paper successes
- broad route-family expansion

### A5 Fail Criteria

A5 fails if:
- no experiment produces any route reaching ladder
- native provenance remains zero across all bounded tests
- evidence shows no executable edge under tested economics
- any experiment breaks zero-trust constraints

### A5 Exit Classification

At node close, classify exactly one:
- `ECONOMICS_UNLOCKED_TO_LADDER`
- `STILL_NO_EDGE_AT_TESTED_BOUNDS`
- `REQUIRES_MINIMAL_SCOPE_EXPANSION`
- `MULTI_FACTOR`

### Verification Required

For every A5 experiment, record:
- exact variable changed
- exact candidate count
- routes reaching ladder
- native provenance count
- sim-pass count
- dominant failure class
- commit SHA
- scanner commands used
- timestamps
- linked evidence files

### First Bounded Experiment

- Variable: `FLASH_AMOUNT_USD`
- Scope: one paper scanner at a time, starting with Base
- Reason: pre-ladder admission is controlled by `flashAmount`, so post-admission ladder band changes alone cannot unlock `size_ladder_band`
- Stop condition: revert immediately if zero-trust telemetry becomes ambiguous or if no new ladder entry evidence is produced

## Halt Conditions

- DEX interface ambiguity
- ABI drift
- Cannot distinguish quote failure from negative economics
- Unresolved Base revert decoding
- Downstream consumer cannot be safely migrated off paper actualPnl
- No profitable routes reaching the ladder in live or bounded paper post-restart runtime
