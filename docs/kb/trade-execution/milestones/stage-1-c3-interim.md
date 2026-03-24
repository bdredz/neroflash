# Stage 1 — Node C3 Interim Milestone

> Date: 2026-03-24
> Status: **A5 COMPLETED — FLASH AMOUNT VARIABLE EXHAUSTED — ECONOMICS QUESTION ESCALATED**

## Atomic Node Map

```
A1 [COMPLETE] — Zero-trust contamination removal
A2 [HALT]     — ladder reached intermittently but all bands negative; economics block, not plumbing
A3 [COMPLETE] — active Base/Arbitrum router families verified against current config and runtime mapping
A4 [COMPLETE] — Base revert decoder fixed and verified by 6 tests
A4.5 [COMPLETE] — native spot checks confirm sampled pre-ladder rejects stay negative
A5 [COMPLETE] — $5,000 cohort tested: NO_CHANGE_PRE_LADDER; proportional loss (~1.29%) proves flash amount is not the controlling variable
Stage 2 [BLOCKED] — no live progression; economics question escalated to operator
```

## Primary Classification

### **ECONOMICS_BLOCK: proportional round-trip loss dominates at all flash sizes**

Market intermittently admits routes to the ladder (pre-restart window showed `directProfitable=1-3` with 1,373 ladder band events), but ALL ladder bands are negative. A5 cohort experiment ($5,000 vs $50,000 baseline, 214 cycles) proved the loss is proportional (~1.29% round-trip) — flash amount is not the variable that controls profitability. The pools lack sufficient price discrepancy.

## Evidence Artifacts

| Document | Path |
|---|---|
| Funnel diagnostic | `evidence/2026-03-24-paper-funnel-diagnostic.md` |
| Pre-ladder diagnostic | `evidence/2026-03-24-pre-ladder-admission-diagnostic.md` |
| A5 $5k cohort experiment | `evidence/2026-03-24-a5-paper-cohort-base-5000.md` |
| Quoter config audit | `audits/2026-03-24-arbitrum-quoter-config-audit.md` |
| Base revert audit | `audits/2026-03-24-base-revert-decoding-audit.md` |
| This milestone | `milestones/stage-1-c3-interim.md` |

## What We Know (Evidence-Based)

1. Commit `96e9763` deployed, Base scanner PID `118149` running with A5 cohort experiment
2. Market intermittently produces profitable routes: pre-restart window had `directProfitable=1-3`, 1,373 ladder band events, 344 ladder results
3. ALL ladder bands ($500, $1000, $1500, $2500) are negative — native quotes confirm
4. A5 $5,000 cohort experiment (214 cycles) produced 0 profitable routes, same as baseline
5. Round-trip loss is proportional (~1.29%) regardless of flash amount: $5k and $50k produce same % loss
6. The zero-trust pipeline works correctly: cohort system, native quotes, ladder, pre-ladder audit all functioning
7. The blocker is pool economics (insufficient price discrepancy), not scanner plumbing or flash amount

## What We Don't Know (Visibility Gaps)

1. Whether other pool pairs beyond current V1 WETH/USDC direct have better economics
2. Whether brief dislocation windows (seen in pre-restart data) ever produce a positive ladder band
3. Whether triangular or multi-hop routes could find edge that direct routes cannot
4. Whether Arbitrum pool pairs behave differently under the same cohort experiment

## A5 Experiment Summary

| Cohort | Cycles | Profitable Routes | Ladder Events | Sim Passes |
|--------|--------|-------------------|---------------|------------|
| Baseline ($50k/10 ETH) | 214 | 0 | 0 | 0 |
| Experiment ($5k/2.33 ETH) | 214 | 0 | 0 | 0 |

**Classification: `NO_CHANGE_PRE_LADDER`**

Flash amount is not the controlling variable. The round-trip AMM cost (~1.29%) exceeds pool price discrepancy at all tested sizes.

## Stage 1 Completion Criteria

Stage 1 requires at minimum:
- `size_ladder_band` events in live runtime → **PARTIALLY MET** (pre-restart window had 1,373)
- `quote_provenance = 'native'` on at least one fresh route → **NOT MET** (ladder uses native quotes but no route upgrades)
- `selected_size_band_usd > 0` on at least one fresh trade → **NOT MET**

**Current: ~0.5/3. Ladder runs intermittently but economics prevent progression.**

## Next Action — Operator Decision Required

The flash-amount variable is exhausted. The next decision is not a tuning question — it's a strategy question:

1. **Wait for market**: The system correctly captures dislocation windows. Keep running and see if a window produces a positive ladder band.
2. **Expand pair universe**: Test whether other pool pairs (beyond WETH/USDC direct) have better round-trip economics.
3. **Deeper economics review**: Analyze whether the 1.29% round-trip cost is inherent to the pools' fee tiers, or whether lower-fee-tier pools exist.

This decision requires operator input — it exceeds single-variable tuning scope.
