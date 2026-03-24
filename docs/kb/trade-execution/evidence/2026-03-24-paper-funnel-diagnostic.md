# Paper Funnel Diagnostic — 2026-03-24 (Rev 3)

> Local-repo truth diagnostic for A2-A4 second inspection.
> Classification: **HEURISTIC_ONLY_EXPORTS__NO_FRESH_A2_BAND_EVENTS**

## Atomic Node Map

```
A1 [PASS] — Zero-trust contamination removal (actualPnl=0 on all 6,768 paper trades)
A2 [CURRENT] — per-band info logging added locally; no fresh band-event cohort captured in repo
A3 [PASS] — active Base/Arbitrum quoter families reconciled against local config + exports
A4 [PASS] — Base revert decoding fix verified by 6 passing source tests
B1 [PASS] — V1 scope lock enforced (only approved routes flow)
B2 [PASS] — Brain evaluation running, accept_paper decisions logged
C1 [PASS] — historical cohorts still show 100% sim revert in exported paper data
C2 [PASS] — local status/audit docs updated to remove stale claims
C3 [HALT] — cannot distinguish quote failure vs negative economics from repo-local runtime evidence yet
```

## Primary Local Cohort

Primary source: `data/trades/2026-03-24.jsonl`

- `67` trades
- window: `2026-03-24T03:12:20Z` -> `2026-03-24T03:13:52Z`
- chain: `arbitrum`
- routeType: `direct`
- routeSource: `onchain_direct`
- status: `paper_reverted`
- quoteProvenance: `heuristic`
- selectedSizeBandUsd: `null` for all `67`
- quotedExpectedPnl: `null` for all `67`
- revertReasonText: `Error(Too little received)` for all `67`

Supporting export: `data/trades/2026-03-23.jsonl`

- `43,081` trades
- `29,002` arbitrum
- `14,079` base

## Fresh Local Runtime Sample (Post-A2 Patch)

Command run:

```bash
node scanner/dist/index.js --chain arbitrum --paper
```

Hard-stopped after ~45s.

Observed output:
- `No active pairs found for chain — scanner will run but cannot log linked trades`
- `pools=0`
- scanner started in paper mode

Result:
- **No fresh `size_ladder_band` or `size_ladder_result` events were emitted in the local runtime sample**
- This means the repo now contains **A2 instrumentation code**, but **not yet a post-patch band-event cohort**

## Candidate Funnel Truth Table (Repo-Local Evidence)

| Funnel Stage | Latest local export | Supporting prior export | Evidence |
|---|---|---|---|
| Candidate trades present | YES (`67`) | YES (`43,081`) | JSONL exports |
| Route family observed | `direct / onchain_direct` | same | JSONL exports |
| Heuristic provenance | YES (`67/67`) | YES in observed cohorts | JSONL exports |
| Native quote upgrade observed | **NO** (`0/67`) | **NO** in export fields reviewed | `quoteProvenance`, `selectedSizeBandUsd` |
| Positive size band observed | **NO** (`0/67`) | **NO** in export fields reviewed | `selectedSizeBandUsd = null` |
| Sim pass observed | **NO** (`0/67`) | **NO** in export fields reviewed | `status` |
| Sim revert observed | **YES** (`67/67`) | YES | `status = paper_reverted` |
| Truthful failure reason observed | YES (`Too little received`) | Arbitrum yes; Base historical docs only | JSONL + prior audits |
| Fresh A2 band-event logs observed | **NO** | **NO** | local runtime sample had `0` active pairs |

## Stage 1 Success Criteria

| Criterion | Required | Current | Met |
|---|---|---|---|
| ≥1 trade with status=paper | YES | **0** | NO |
| ≥1 trade with quote_provenance=native | YES | **0** | NO |
| ≥1 trade with selected_size_band_usd>0 | YES | **0** | NO |

**Stage 1: NOT MET (0/3 criteria)**

## What A2 Now Proves

- `scanner/src/core/size-ladder.ts` now emits `size_ladder_band` at info level with:
  - `chain`
  - `routeType`
  - `routeSource`
  - `routeFamily`
  - `routerAddresses`
  - `dexFamilies`
  - `bandUsd`
  - `quoteAttempted`
  - `quoteSuccess`
  - `quoteError`
  - `quotedOutputWei`
  - `grossProfitUsd`
  - `gasCostUsd`
  - `flashFeeUsd`
  - `netEstimateUsd`
  - rejection/profitability reason
- `size_ladder_result` now emits summary counts for quoted / failed / capped / positive bands

## What A2 Still Does Not Prove

- The local repo still lacks a fresh runtime cohort containing `size_ladder_band` events
- Therefore repo-local evidence still cannot answer:
  - quote succeeded but net was negative
  - quote threw
  - quote succeeded then stale/block drift invalidated it

## Required Answers (Updated)

| Question | Answer | Evidence |
|---|---|---|
| Size ladder instrumented locally? | YES | code review |
| Fresh band-event cohort captured locally? | **NO** | 45s local run had `0` active pairs |
| Any native quotes succeed in repo-local runtime sample? | **UNKNOWN** | no band events emitted |
| Any positive size bands in latest export? | **NO** | `selectedSizeBandUsd = null` for `67/67` |
| Any routes upgrade to native in latest export? | **NO** | `quoteProvenance = heuristic` for `67/67` |
| Can repo-local evidence distinguish quote failure vs negative economics? | **NO** | HALT condition remains active |
| Is failure reason truthful for latest local export? | YES | `Error(Too little received)` for `67/67` |

## Primary Classification

### **HALT: INSUFFICIENT_FRESH_A2_RUNTIME_EVIDENCE**

The local repo now contains the correct A2 logging contract, but there is still no fresh repo-local runtime cohort showing those fields in action. The latest export remains purely heuristic-provenance paper reverts, and the fresh local scanner run found no active pairs.

## Next Surgical Action

Capture a fresh local or VPS runtime cohort containing `size_ladder_band` / `size_ladder_result` events, then classify:
- no positive band
- quote exception
- stale quote
- block drift

Until that cohort exists, A5 must remain blocked.
