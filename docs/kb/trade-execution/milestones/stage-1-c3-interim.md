# Stage 1 — Node C3 Interim Milestone

> Date: 2026-03-24
> Status: **A2 DEPLOYED — LIVE RUNTIME HALT BEFORE SIZE LADDER**

## Atomic Node Map

```
A1 [COMPLETE] — Zero-trust contamination removal
A2 [HALT]     — deployed scanners online; post-restart runtime is not reaching the size ladder
A3 [COMPLETE] — active Base/Arbitrum router families verified against current config and runtime mapping
A4 [COMPLETE] — Base revert decoder fixed and verified by 6 tests
B1 [COMPLETE] — V1 scope lock enforcement
B2 [COMPLETE] — Brain evaluation pipeline
C1 [COMPLETE] — restart-boundary paper cohorts still logged
C2 [COMPLETE] — docs reconciled to deployed runtime truth
C3 [HALT]     — no fresh post-restart `size_ladder_band` sample yet
```

## Primary Classification

### **HALT: live runtime is blocked before the ladder**

Commit `e590f9d` is deployed and both scanners restarted successfully. Fresh post-restart live logs show active pairs on both chains, but `directProfitable = 0` and `totalRoutes = 0`, so no route is entering `processRouteCandidate()` and no `size_ladder_band` events are emitted.

## Evidence Artifacts

| Document | Path |
|---|---|
| Funnel diagnostic | `evidence/2026-03-24-paper-funnel-diagnostic.md` |
| Quoter config audit | `audits/2026-03-24-arbitrum-quoter-config-audit.md` |
| Base revert audit | `audits/2026-03-24-base-revert-decoding-audit.md` |
| This milestone | `milestones/stage-1-c3-interim.md` |

## What We Know (Evidence-Based)

1. Commit `e590f9d` is pushed, deployed, and PM2 restarted with Base PID `112258` and Arbitrum PID `112259`
2. Fresh post-restart live logs show active pairs on both chains:
   - Base `directCandidatePairs=1`
   - Arbitrum `directCandidatePairs=3`
3. Fresh post-restart live logs also show `directProfitable=0` and `totalRoutes=0` on both chains
4. Fresh post-restart live log grep shows `0` `size_ladder_band` and `0` `size_ladder_result` events
5. The last pre-restart DB cohort still shows `6` heuristic-only `paper_reverted` trades at the restart boundary
6. A3 config verification and A4 decoder tests remain valid; the A2 blocker is runtime, not code

## What We Don't Know (Visibility Gaps)

1. Whether any fresh post-restart route can reach the size ladder
2. Whether native quote attempts now fail or simply never execute
3. Whether stale quote or block drift appears once the ladder is exercised
4. Whether the live market has fully lost direct-route edge at the heuristic flash amount

## Next Surgical Action

Collect one post-restart runtime cohort where `totalRoutes > 0` and the ladder is actually exercised. Until that exists, the operator should treat A2 as deployed but blocked before quote classification.

## Stage 1 Completion Criteria

Stage 1 requires at minimum:
- `size_ladder_band` events in live runtime
- `quote_provenance = 'native'` on at least one fresh route
- `selected_size_band_usd > 0` on at least one fresh trade

**Current: 0/3. Not met. A5 remains blocked.**
