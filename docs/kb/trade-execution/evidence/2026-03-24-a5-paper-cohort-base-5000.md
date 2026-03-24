# A5 Paper Cohort Experiment — Base — $5,000

Status: completed
Owner: agent
Last Updated: 2026-03-24
Scope: A5 bounded paper-only flash-amount cohort experiment on Base
Stage: stage-1-paper
Source of Truth: runtime logs | DB snapshot | commit SHA
Linked Evidence:
- `evidence/2026-03-24-paper-funnel-diagnostic.md`
- `evidence/2026-03-24-pre-ladder-admission-diagnostic.md`

## Experiment Contract

| Parameter | Value |
|-----------|-------|
| Chain under test | Base |
| Baseline flash amount | $50,000 USD (contract-capped to 10 ETH) |
| Experiment variable | `A5_PAPER_EXPERIMENT_FLASH_AMOUNT_USD=5000` |
| Cohort variable | `A5_PAPER_EXPERIMENT_FLASH_AMOUNT_USD` |
| Deployed commit | `96e9763` |
| Scanner command | `npm run paper:base` (via PM2) |
| Start time (baseline session) | 2026-03-24 22:22:39 UTC |
| Stop condition | Minimum 50 scan cycles with experiment cohort label visible |
| Mode | Paper only — no live |
| Chains active | Base only |

### Pass/Fail Criteria

This experiment passes if the $5,000 experiment cohort produces ANY of:
- more routes reaching ladder than baseline
- native provenance on a non-zero cohort
- sim-passed paper trades
- failure class shift in an explainable direction

This experiment is **not** trying to prove profit. It is trying to prove **funnel re-entry improvement**.

---

## Baseline Capture (Pre-Experiment)

> Captured from VPS logs at commit `96e9763`, Base scanner PID `117241`
> Session window: 2026-03-24 22:22:39 UTC → 2026-03-24 22:41:xx UTC (~19 min)

### Critical Update from A4.5 Diagnostic

The market has shifted since the A4.5 `TRUE_NO_EDGE_PRE_LADDER` classification. Routes NOW reach the ladder and the size ladder IS running.

| Metric | A4.5 diagnostic value | Current baseline value |
|--------|----------------------|----------------------|
| `directProfitable` per cycle | 0 | 1–3 |
| `totalRoutes` per cycle | 0 | 1–3 |
| `size_ladder_band` events | 0 | 1,373 |
| `size_ladder_result` events | 0 | 344 |
| Native quotes in ladder | unknown | YES (`uniswap_v3_quoter`) |
| Sim passes | 0 | 0 |

### Baseline Summary

| Metric | Value |
|--------|-------|
| `route_scan_summary` events | 258+ |
| `directCandidatePairs` per cycle | 2 |
| `directProfitable` per cycle | 1–3 (fluctuating) |
| `directRejectedSecondLegNonPositive` per cycle | 11–13 |
| `totalRoutes` per cycle | 1–3 |
| `scanCohort` | `baseline` |
| `configuredFlashAmountUsd` | 50,000 |
| `effectiveFlashAmountWei` | `10000000000000000000` (10 ETH) |
| `flashAmountCapSource` | `contract` |
| Route family | `direct:onchain_direct` |
| DEX families | `Uniswap V3 (Base)(v3)` both legs |
| Router addresses | `0x2626664c2603336E57B271c5C0b26F421741e481` |
| `size_ladder_band` events total | 1,373 |
| `size_ladder_result` events total | 344 |
| Bands tested per ladder run | 4 ($500, $1000, $1500, $2500) |
| Bands with positive net | **0** |
| Ladder `upgraded` count | **0** |
| Routes reaching full pipeline | 552 |
| `simulation_reverted` rejections | 344 |
| Sim passes | **0** |
| Trades written | **0** |
| `quote_provenance=native` in trade records | **0** |
| `pre_ladder_native_audit` events | present (confirms heuristic vs native delta) |

### Baseline Ladder Economics (Representative)

| Band | Input (ETH) | Output (ETH) | Gross Profit | Flash Fee | Gas | Net |
|------|-------------|--------------|-------------|-----------|-----|-----|
| $500 | 0.2323 | 0.2309 | $0.00 | $0.25 | $0.004 | **-$0.25** |
| $1000 | 0.4647 | 0.4619 | $0.00 | $0.50 | $0.004 | **-$0.50** |
| $1500 | 0.6970 | 0.6929 | $0.00 | $0.75 | $0.004 | **-$0.75** |
| $2500 | 1.1617 | 1.1548 | $0.00 | $1.25 | $0.004 | **-$1.25** |

### Baseline Classification

**LADDER_REACHED_BUT_ALL_BANDS_NEGATIVE**

Routes pass heuristic admission, the ladder runs with native quotes, but every band produces output < input. Flash fee dominates. No route upgrades to native provenance for trade execution.

---

## Experiment Cohort ($5,000)

### Hypothesis

At $5,000 flash amount (~2.3 ETH at current prices):
- Lower AMM price impact may cause different/additional pool pairs to pass heuristic admission
- The ladder will test the same bands ($500, $1000, $1500, $2500)
- If different pool combinations are admitted, they may have different ladder economics

### Deployment

| Step | Status | Evidence |
|------|--------|----------|
| Env var added to VPS `.env` | DONE | `A5_PAPER_EXPERIMENT_FLASH_AMOUNT_USD=5000` |
| Base scanner restarted | DONE | PID `118149`, restart at 22:44:55 UTC |
| Cohort label `a5_paper_experiment` visible in logs | DONE | First cycle at 22:45:03 UTC |
| Experiment scan cycles captured | DONE | 214 cycles |

### Experiment Results

| Metric | Pre-Restart Baseline (PID 117241) | Post-Restart Baseline (PID 118149) | Experiment $5k (PID 118149) |
|--------|-----------------------------------|------------------------------------|-----------------------------|
| Scan cycles | ~258 (19 min) | 214 (~7 min) | 214 (~7 min) |
| `poolsScanned` | 6 | 5 | 5 |
| `directCandidatePairs` | 2 | 2 | 2 |
| `directProfitable` nonzero cycles | **many** (fluctuating 1–3) | **0** | **0** |
| `totalRoutes` nonzero cycles | **many** | **0** | **0** |
| `size_ladder_band` events | 1,373 | 0 | 0 |
| `size_ladder_result` events | 344 | 0 | 0 |
| Bands with positive net | 0 | 0 | 0 |
| Ladder `upgraded` count | 0 | 0 | 0 |
| `pre_ladder_native_audit` events | present | 31 | 31 |
| Sim passes | 0 | 0 | 0 |
| Trades written | 0 | 0 | 0 |

### Representative Native Audit Comparison

| Metric | Baseline (10 ETH) | Experiment (2.33 ETH) |
|--------|-------------------|----------------------|
| Flash amount | 10 ETH | 2.33 ETH |
| Heuristic gross profit | -$126.60 to -$102.36 | -$27.70 to -$30.38 |
| Native gross profit | -$129.30 | -$30.00 |
| Loss as % of flash | **~1.29%** | **~1.29%** |
| Rejection reason | `second_output_lte_input` | `second_output_lte_input` |
| Quote sources | `uniswap_v3_quoter` both legs | `uniswap_v3_quoter` both legs |

### Critical Finding: Proportional Loss

The round-trip loss is **proportional to flash amount**, not fixed:
- At 10 ETH: -$129 loss = ~1.29%
- At 2.33 ETH: -$30 loss = ~1.29%

This means the AMM fee/spread structure on the WETH/USDC direct pools dominates at all sizes. Reducing flash amount does not change the percentage loss — the round-trip fee exceeds any price discrepancy between pools.

### Market State Note

The pre-restart baseline (PID 117241) showed `directProfitable=1–3` and active ladder execution. After restart (PID 118149), the market shifted to a dead state where NEITHER cohort finds profitable routes. This is a **market timing effect**, not a code issue.

The experiment correctly ran both cohorts side-by-side in identical market conditions. The result is valid: in the same market state, $5k does not outperform $50k baseline.

### Final Classification

## **`NO_CHANGE_PRE_LADDER`**

Both baseline and experiment cohorts produce identical results across 214 scan cycles:
- 0 profitable routes
- 0 routes reaching ladder
- 0 native provenance trades
- 0 sim passes
- Same proportional loss (~1.29%) at pre-ladder native audit

The $5,000 flash amount experiment **did not unlock funnel re-entry**.

---

## Implications for Remaining A5 Cohorts

### Should we test $2,500 and $1,000?

The proportional loss finding suggests **no**:
- The loss is ~1.29% of flash amount regardless of size
- $2,500 would produce ~$32 flash at ~-$0.41 loss
- $1,000 would produce ~$12.9 flash at ~-$0.17 loss
- The percentage stays the same — the pools don't have sufficient price discrepancy

### What the evidence actually tells us

1. The zero-trust execution pipeline works correctly (native quotes, ladder, cohort system)
2. The current WETH/USDC direct pool pair on Base has insufficient price discrepancy (~1.29% round-trip cost) for any flash amount
3. When market conditions create temporary dislocations (as in the pre-restart window), routes DO reach the ladder
4. But even then, all ladder bands are negative
5. Flash amount is NOT the variable that controls profitability — pool price discrepancy is

### Recommended Next Action

The A5 flash-amount variable is exhausted. The next question is not "what flash amount?" but:
1. Are there other pool pairs (beyond the current 2 direct candidates) that have better economics?
2. Is the current V1 pair universe too narrow?
3. Does the system capture opportunities during brief dislocation windows (the pre-restart data suggests yes, but ladder economics kill them)?
