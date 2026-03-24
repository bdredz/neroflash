# Pre-Ladder Admission Diagnostic — 2026-03-24

> Node A4.5 runtime diagnostic for the heuristic direct-route admission gate.
> Classification: **TRUE_NO_EDGE_PRE_LADDER**

## Atomic Node Map

```
A1 [COMPLETED]  — Zero-trust paper PnL contamination removed
A2 [HALT]       — size ladder still not reached in fresh live runtime
A3 [COMPLETED]  — quoter families/config verified
A4 [COMPLETED]  — Base revert decoder fixed and test-verified
A4.5 [COMPLETED] — pre-ladder admission diagnosed against live runtime + native spot checks
A5 [CURRENT]    — bounded paper-only economics tuning is the next node
```

## Objective

Prove whether `findRoutes()` is discarding valid direct candidates before the zero-trust quote layer, or correctly rejecting a true no-edge market.

## Runtime Cohort

- repo commit pushed: `96821b0`
- VPS deployed via cherry-pick because `/home/ubuntu` `main` contains local data-export commits
- VPS runtime commit for A4.5 code: `fcf342e`
- restart timestamp anchor: `2026-03-24 19:24:42 UTC`
- Base scanner PID: `115643`
- Arbitrum scanner PID: `115650`

## Instrumentation Added

Fresh live runtime now emits:

- `pre_ladder_direct_rejected`
- `pre_ladder_native_audit`
- expanded `route_scan_summary` with:
  - `directRejectedInvalidPoolCombo`
  - `directRejectedFirstOutputZero`
  - `directRejectedSecondLegNonPositive`

## Fresh Live Results

### Base

Observed after restart:

- active pairs loaded: `12`
- representative route scan:
  - `directCandidatePairs=2`
  - `directProfitable=0`
  - `directRejectedInvalidPoolCombo=0`
  - `directRejectedFirstOutputZero=0`
  - `directRejectedSecondLegNonPositive=2`
  - `totalRoutes=0`
- counted events for PID `115643` in the sample window:
  - `pre_ladder_direct_rejected`: `60`
  - `pre_ladder_native_audit`: `2`

Representative rejected candidates:

1. `0xb4cb800910b228ed3d0834cf79d697127bbb00e5 -> 0xd0b53d9277642d899df5c87a3966a349a798f224`
   - flash amount: `10 WETH`
   - heuristic first output: `21170124577`
   - heuristic second output: `9941725576939162596`
   - heuristic gross profit: `-58274423060837404 wei`
2. `0xd0b53d9277642d899df5c87a3966a349a798f224 -> 0xb4cb800910b228ed3d0834cf79d697127bbb00e5`
   - flash amount: `10 WETH`
   - heuristic first output: `21166641743`
   - heuristic second output: `9938454691136786371`
   - heuristic gross profit: `-61545308863213629 wei`

Native spot checks on those near-zero rejects:

1. same route direction as sample #1
   - native quoted output: `9939679474356873778`
   - native gross profit: `-60320525643126222 wei`
   - heuristic vs native delta: `-2046102582288818 wei`
2. reverse direction
   - native quoted output: `9939679474356873778`
   - native gross profit: `-60320525643126222 wei`
   - heuristic vs native delta: `1224783220087407 wei`

Result:
- heuristic and native both stay negative
- heuristic is close on Base; one direction slightly optimistic, the other slightly pessimistic

### Arbitrum

Observed after restart:

- active pairs loaded: `14`
- representative route scan:
  - `directCandidatePairs=3`
  - `directProfitable=0`
  - `directRejectedInvalidPoolCombo=0`
  - `directRejectedFirstOutputZero=0`
  - `directRejectedSecondLegNonPositive=2`
  - `totalRoutes=0`
- counted events for PID `115650` in the sample window:
  - `pre_ladder_direct_rejected`: `12`
  - `pre_ladder_native_audit`: `2`

Representative rejected candidates:

1. `0xc6962004f452be9203591991d15f6b388e09e8d0 -> 0x6f38e884725a116c9c7fbf208e79fe8828a2595f`
   - flash amount: `10 WETH`
   - heuristic first output: `21162400450`
   - heuristic second output: `9941359306346111585`
   - heuristic gross profit: `-58640693653888415 wei`
2. reverse direction
   - flash amount: `10 WETH`
   - heuristic first output: `21159698447`
   - heuristic second output: `9938820854606800607`
   - heuristic gross profit: `-61179145393199393 wei`

Native spot checks on those near-zero rejects:

1. same route direction as sample #1
   - native quoted output: `9909958627517362133`
   - native gross profit: `-90041372482637867 wei`
   - heuristic vs native delta: `-31400678828749452 wei`
2. reverse direction
   - native quoted output: `9909958627517362133`
   - native gross profit: `-90041372482637867 wei`
   - heuristic vs native delta: `-28862227089438474 wei`

Result:
- heuristic and native both stay negative
- heuristic is materially optimistic on Arbitrum, but not enough to flip sign

### Post-Restart Trades

- trades written after `2026-03-24 19:24:42 UTC`: `0`

This is consistent with `totalRoutes=0` after the pre-ladder gate.

## Interpretation

### Proven

- the fresh live blocker is upstream of `processRouteCandidate()`
- active pairs exist on both chains
- current live direct candidates are being rejected because `secondOutput <= flashAmount`
- for bounded near-zero rejects, native spot checks confirm the same negative sign
- therefore the current live market is not hiding valid direct routes behind an overly strict prefilter in the sampled cohort

### Not Proven

- no claim is made about all route families or all possible sizes
- no claim is made about larger paper-only flash sizes outside the current heuristic flash amount
- no claim is made about the ladder, stale quote, or block drift, because the ladder still does not run

## Final Classification

### **TRUE_NO_EDGE_PRE_LADDER**

The heuristic prefilter is not the primary bug in the sampled live cohort. On both Base and Arbitrum, rejected near-zero direct candidates remained negative under paper-only native quoting. The zero-trust quote layer confirms no viable edge on the sampled current direct pairs at the current heuristic flash size.

## Recommended Next Step

Do not open live.

Proceed to reconciled A5:

- start with one-variable paper-only flash-amount tuning, because `findRoutes()` admission is controlled by `flashAmount`
- record configured flash amount, cap source, candidate count, routes reaching ladder, native provenance count, and sim-pass count
- only inspect post-admission economics assumptions after a route survives admission

A2 remains halted until a route actually reaches `size_ladder_band`.
