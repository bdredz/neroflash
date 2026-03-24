# Stage 1 — Node C3 Interim Milestone

> Date: 2026-03-24
> Status: **A2 HALTED PRE-LADDER — A5 CURRENT FOR BOUNDED PAPER-ONLY ECONOMICS TUNING**

## Atomic Node Map

```
A1 [COMPLETE] — Zero-trust contamination removal
A2 [HALT]     — deployed scanners online; post-restart runtime is not reaching the size ladder
A3 [COMPLETE] — active Base/Arbitrum router families verified against current config and runtime mapping
A4 [COMPLETE] — Base revert decoder fixed and verified by 6 tests
A4.5 [COMPLETE] — native spot checks confirm sampled pre-ladder rejects stay negative
A5 [CURRENT]  — bounded paper-only economics tuning to re-enter the truthful funnel
Stage 2 [BLOCKED] — no live progression before A5 evidence
```

## Primary Classification

### **HALT: live runtime is blocked before the ladder**

Commit `96821b0` is deployed and both scanners restarted successfully. Fresh post-restart live logs show active pairs on both chains, but `directProfitable = 0` and `totalRoutes = 0`. The new A4.5 native spot checks on sampled near-zero rejects also stay negative, so the current live state is a true pre-ladder no-edge condition, not a hidden quote-layer miss.

## Evidence Artifacts

| Document | Path |
|---|---|
| Funnel diagnostic | `evidence/2026-03-24-paper-funnel-diagnostic.md` |
| Pre-ladder diagnostic | `evidence/2026-03-24-pre-ladder-admission-diagnostic.md` |
| Quoter config audit | `audits/2026-03-24-arbitrum-quoter-config-audit.md` |
| Base revert audit | `audits/2026-03-24-base-revert-decoding-audit.md` |
| This milestone | `milestones/stage-1-c3-interim.md` |

## What We Know (Evidence-Based)

1. Commit `96821b0` is pushed, deployed, and PM2 restarted with Base PID `115643` and Arbitrum PID `115650`
2. Fresh post-restart live logs show active pairs on both chains:
   - Base `directCandidatePairs=2`
   - Arbitrum `directCandidatePairs=3`
3. Fresh post-restart live logs also show `directProfitable=0` and `totalRoutes=0` on both chains
4. Fresh post-restart live log grep still shows `0` `size_ladder_band` and `0` `size_ladder_result` events
5. A4.5 native spot checks on sampled Base + Arbitrum near-zero rejects remain negative
6. The last pre-restart DB cohort still shows `6` heuristic-only `paper_reverted` trades at the restart boundary
7. A3 config verification and A4 decoder tests remain valid; the current blocker is economics, not quoter plumbing

## What We Don't Know (Visibility Gaps)

1. Whether a bounded paper-only flash-size adjustment can move any sampled direct route positive
2. Whether edge exists only outside the current heuristic flash amount
3. Whether stale quote or block drift appears once the ladder is eventually exercised
4. Whether any non-direct V1-approved family behaves differently under the same bounded economics test

## Next Surgical Action

Execute reconciled A5 with one variable at a time:

1. tune paper-only flash amount because that is the active pre-ladder admission lever
2. record routes reaching ladder, native provenance count, and sim-pass count
3. only inspect post-admission economics assumptions if routes survive admission

## Stage 1 Completion Criteria

Stage 1 requires at minimum:
- `size_ladder_band` events in live runtime
- `quote_provenance = 'native'` on at least one fresh route
- `selected_size_band_usd > 0` on at least one fresh trade

**Current: 0/3. Not met. A5 is the active unlock node.**
