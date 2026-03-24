# Stage 1 — Node C3 Interim Milestone

> Date: 2026-03-24
> Status: **A2 LOCAL INSTRUMENTATION COMPLETE — A5 BLOCKED PENDING FRESH BAND-EVENT COHORT**

## Atomic Node Map

```
A1 [COMPLETE] — Zero-trust contamination removal
A2 [CURRENT]  — size-ladder info logging expanded to full local contract
A3 [COMPLETE] — active Base/Arbitrum router families verified against local config + exports
A4 [COMPLETE] — Base revert decoder fixed and verified by 6 tests
B1 [COMPLETE] — V1 scope lock enforcement
B2 [COMPLETE] — Brain evaluation pipeline
C1 [COMPLETE] — Auditor critical alert for 100% revert rate
C2 [COMPLETE] — docs reconciled to local repo truth
C3 [HALT]     — no fresh repo-local `size_ladder_band` sample yet
```

## Primary Classification

### **HALT: A2 evidence still missing**

Local code now emits the required per-band logging fields, but the repo does not yet contain a fresh runtime sample that exercised those paths. A 45-second local Arbitrum scanner run after the patch produced `0` active pairs and therefore `0` `size_ladder_band` events.

## Evidence Artifacts

| Document | Path |
|---|---|
| Funnel diagnostic | `evidence/2026-03-24-paper-funnel-diagnostic.md` |
| Native quote audit | `audits/2026-03-24-arbitrum-native-quote-audit.md` |
| Quoter config audit | `audits/2026-03-24-arbitrum-quoter-config-audit.md` |
| This milestone | `milestones/stage-1-c3-interim.md` |

## What We Know (Evidence-Based)

1. Latest local export (`2026-03-24`) contains `67` Arbitrum paper trades, all `paper_reverted`, all `heuristic`, all `selectedSizeBandUsd = null`
2. Supporting prior local export (`2026-03-23`) contains `43,081` trades: `29,002` Arbitrum and `14,079` Base
3. Active observed paper-flow families are UniV3 Arbitrum and, in the prior local cohort, UniV3 Base
4. Camelot and Aerodrome Slipstream are configured but not observed in local paper-flow exports
5. Zero-trust `actualPnl = 0` remains enforced and regression tests pass
6. Base revert decoding is fixed and verified by 6 source tests

## What We Don't Know (Visibility Gaps)

1. Whether fresh native quote attempts now succeed with negative economics or fail with exceptions
2. The exact post-patch per-band output amounts and errors
3. Whether stale quote or block drift is the first post-quote rejection mode in a fresh cohort
4. Whether any edge exists at sizes between the ladder bands and heuristic flash amount

## Next Surgical Action

Collect one runtime cohort that includes `size_ladder_band` events from the patched scanner. Until that exists, the operator should treat A2 as code-complete but evidence-incomplete.

## Stage 1 Completion Criteria

Stage 1 requires ≥1 paper trade with:
- `status = 'paper'` (simulation passed)
- `quote_provenance = 'native'`
- `selected_size_band_usd > 0`

**Current: 0/1. Not met. A5 remains blocked.**
