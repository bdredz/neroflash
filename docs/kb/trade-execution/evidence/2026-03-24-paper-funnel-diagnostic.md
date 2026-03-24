# Paper Funnel Diagnostic — 2026-03-24 (Rev 4)

> Deployed-runtime truth diagnostic for A2-A4 second inspection.
> Classification: **DEPLOYED__POST_RESTART_PRE_LADDER_BLOCK**

Superseded in precision by `2026-03-24-pre-ladder-admission-diagnostic.md`, which proves sampled live direct candidates remain negative under both heuristic and native quotes. This document remains the A2 halt artifact; reconciled A5 is now the active bounded paper-only economics node.

## Atomic Node Map

```
A1 [PASS] — Zero-trust contamination removal
A2 [HALT] — deployed scanners online; A5 must re-enter the size ladder before A2 can classify in-ladder failures
A3 [PASS] — active Base/Arbitrum quoter families reconciled against current config + runtime mapping
A4 [PASS] — Base revert decoding fix verified by tests; fresh post-restart Base runtime not yet exercised
B1 [PASS] — V1 scope lock enforced
B2 [PASS] — Brain evaluation pipeline remains active
C1 [PASS] — last pre-restart paper cohort still shows heuristic-only simulation reverts
C2 [PASS] — docs reconciled to deployed runtime truth
C3 [HALT] — live runtime cannot classify ladder outcomes because the ladder is not being reached
```

## Deployment + Runtime Verification

Deployment:
- commit: `96821b0`
- push: `main`
- VPS deploy completed via `git fetch` + cherry-pick on VPS `main`, then `npm run build && pm2 restart all`
- PM2 verification: `base-scanner`, `arbitrum-scanner`, `ops-agent` all `online`
- post-restart PIDs:
  - Base: `115643`
  - Arbitrum: `115650`

Active pairs observed post-restart:
- Base: `directCandidatePairs=2`
- Arbitrum: `directCandidatePairs=3`

Fresh post-restart ladder observation:
- `grep 'size_ladder_' /home/ubuntu/logs/base-scanner-out.log` -> no lines
- `grep 'size_ladder_' /home/ubuntu/logs/arb-scanner-out.log` -> no lines

## Fresh Live Cohorts

### 1. Last pre-restart paper trades

Fresh DB rows at the restart boundary:
- `2026-03-24 18:14:30` Arbitrum, old PID family `104073`
- `2026-03-24 18:14:31` Base, old PID family `104072`

Observed:
- `6` trades total
- status: `paper_reverted`
- quoteProvenance: `heuristic`
- selectedSizeBandUsd: `null`
- quotedExpectedPnl: `null`
- revert reason codes:
  - Arbitrum: `Error`
  - Base: `UnknownSelector`

This cohort proves paper trades were still flowing up to the restart boundary, but it does not prove post-patch ladder behavior because those rows were emitted by pre-restart PIDs.

### 2. Post-restart live runtime

Observed from live logs after PM2 restart:
- Base (`115643`):
  - `directCandidatePairs=2`
  - `directProfitable=0`
  - `totalRoutes=0`
- Arbitrum (`115650`):
  - `directCandidatePairs=3`
  - `directProfitable=0`
  - `totalRoutes=0`

Result:
- scanners are online
- active pairs exist
- no routes are reaching `processRouteCandidate()` post-restart
- therefore no `size_ladder_band` or `size_ladder_result` events are emitted

## Candidate Funnel Truth Table

| Funnel Stage | Fresh deployed runtime | Supporting evidence | Evidence |
|---|---|---|---|
| Active pairs observed | YES | Base + Arbitrum live logs | `directCandidatePairs > 0` |
| Route family observed | `direct / onchain_direct` | restart-boundary trades + live summaries | scanner logs + DB |
| Direct profitable routes observed post-restart | **NO** | both chains | `directProfitable = 0` |
| Routes passed to route processor post-restart | **NO** | both chains | `totalRoutes = 0` |
| Fresh A2 band-event logs observed | **NO** | both chains | live log grep |
| Native quote upgrade observed post-restart | **NO OBSERVED** | no route processor entry | no `size_ladder_result` |
| Sim pass observed post-restart | **NO** | no fresh post-restart trades | DB |
| Sim revert observed at restart boundary | YES (`6/6`) | old PID cohort only | DB + logs |
| Truthful failure reason observed post-restart | **UNKNOWN** | ladder not reached | HALT |

## Stage 1 Success Criteria

| Criterion | Required | Current | Met |
|---|---|---|---|
| >=1 post-restart ladder band event | YES | **0** | NO |
| >=1 post-restart route with `quote_provenance = native` | YES | **0** | NO |
| >=1 post-restart trade with `selected_size_band_usd > 0` | YES | **0** | NO |

**Stage 1: NOT MET (0/3 criteria)**

## What A2 Now Proves

- `scanner/src/core/size-ladder.ts` is deployed with per-band info logging
- the deployed scanners are online and actively scanning
- the current live post-restart market is not producing profitable direct routes at the heuristic flash amount on Base or Arbitrum

## What A2 Still Does Not Prove

- no fresh post-restart runtime cohort contains `size_ladder_band`
- therefore live-runtime evidence still cannot answer:
  - quote succeeded but net was negative
  - quote threw
  - quote succeeded then stale or block drift invalidated it

## Required Answers

| Question | Answer | Evidence |
|---|---|---|
| Patch deployed to live runtime? | YES | PM2 restart + commit `96821b0` |
| Scanners restarted successfully? | YES | PIDs `115643` / `115650` online |
| Active pairs observed post-restart? | YES | `directCandidatePairs > 0` on both chains |
| Fresh band-event cohort captured post-restart? | **NO** | no `size_ladder_*` lines |
| Any native quotes succeed in deployed runtime sample? | **UNKNOWN** | ladder not reached |
| Any positive size bands post-restart? | **UNKNOWN** | ladder not reached |
| Any routes upgrade to native post-restart? | **NO OBSERVED** | no `size_ladder_result` |
| Can live-runtime evidence distinguish quote failure vs negative economics inside the ladder? | **NO** | HALT condition remains active |
| Is the immediate post-restart blocker visible? | YES | `directProfitable=0`, `totalRoutes=0` |

## Primary Classification

### **HALT: POST_RESTART_PRE_LADDER_NEGATIVE_ECONOMICS**

The patch is deployed and the scanners are live, but the fresh post-restart runtime is not producing profitable routes to feed into `processRouteCandidate()`. On both chains, live summaries show active pairs with `directCandidatePairs > 0` and `directProfitable = 0`, which keeps `totalRoutes = 0` and prevents the size ladder from running at all.

This is closest to a negative-economics class, but it is a pre-ladder block. The required A2 ladder classification buckets remain unproven because no fresh route has entered the ladder.

## Next Surgical Action

Do not move to live.

Next action is reconciled A5:
- run one-variable paper-only flash-amount tuning so the system can truthfully test whether routes can re-enter the funnel
- only after the ladder is actually exercised can A2 classify:
  - `QUOTE_FAILURE`
  - `NEGATIVE_ECONOMICS`
  - `STALE_QUOTE`
  - `BLOCK_DRIFT`
  - `MULTI_FACTOR`
