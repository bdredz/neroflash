# Trade Analysis Tools Roadmap

> Created: 2026-03-23
> Status: Phase 1 shipped (SQL + reasoning skill). Python tools queued per data readiness triggers.

## Context

Zero-trust trade data hardening deployed 2026-03-22. Prior to this, ALL 3,338 paper trades had `actual_pnl=0` due to a 54-byte API key overflow silently breaking every eth_call simulation. Win rate was artificially 0% — a measurement problem, not a performance problem. Fresh, trustworthy data is now flowing via `paper_reverted` status separation, trade validation guards, and sim revert rate alerts.

## Tool Evaluation — Imperative Alignment Gate

### empyrical (Sharpe, drawdown, Calmar)

| Gate | Answer |
|------|--------|
| Imperative trace | #1 Peak performance — risk-adjusted metrics tell you if you're actually good or just lucky |
| Elite performance test | Yes, but **only with clean data**. Running Sharpe on 3,338 trades where actual_pnl=0 produces meaningless numbers |
| Data quality test | Requires minimum ~50-100 trades with REAL P&L |
| Verdict | **Yes, but not yet.** Queue it for when we have 100+ sim-pass paper trades with real actual_pnl values |

### vectorbt (parameter sweep)

| Gate | Answer |
|------|--------|
| Imperative trace | #1 Peak performance — optimal flash amounts = more profit per trade |
| Elite performance test | High value, but we need to know which pairs WIN first before optimizing amounts |
| Data quality test | Needs win/loss signal. Can't optimize flash amounts if every trade shows 0 P&L |
| Verdict | **Not yet.** Premature optimization. We don't know which pairs are profitable — optimizing flash amounts on unproven pairs is wasted compute |

### statsmodels (GARCH/regime)

| Gate | Answer |
|------|--------|
| Imperative trace | #4 Don't defer — but this IS a "future improvement" right now |
| Elite performance test | Regime detection is elite, but the brain already has regime awareness (fastmarket/normal/stale) |
| Gap it fills | We already have `brainRegime` in every trade. Adding GARCH on pool volatility is a refinement, not a foundation |
| Verdict | **Not now.** The brain's existing regime detection hasn't been validated yet. Validate before layering |

### MLFinLab (meta-labeling)

| Gate | Answer |
|------|--------|
| Imperative trace | #1 — filtering false positives is directly profit-driving |
| Elite performance test | Highest potential ROI of all four tools. But needs labeled training data |
| Data quality test | Needs hundreds of trades with known outcomes (sim pass + actual result) |
| Verdict | **Future priority #1 when data exists.** This is the tool that moves brain from shadow to evidence-based live |

## Tool Adoption Roadmap

| Phase | Trigger | Tool | Action |
|-------|---------|------|--------|
| Now | 0 clean trades | None | Build the skill with SQL + reasoning |
| 50+ sim-pass trades | First real data | empyrical | Add Sharpe/drawdown to daily report |
| 200+ trades + wins | Win signal exists | vectorbt | Parameter sweep on proven pairs |
| Brain goes live | Real execution data | MLFinLab | Meta-labeling to filter false positives |
| Optimization phase | Pairs graduating | statsmodels | GARCH refinement on pool volatility |

## Trade Review Skill — Phase 1 Design

### Barbell Left: Deterministic Audit
- Trade pipeline health (trade-ops-auditor results)
- Sim pass/fail ratio since last review
- Per-chain, per-route-type, per-pair breakdown
- Cost structure (gas vs flash fee vs profit)
- Brain decision distribution (accept/reject/quarantine rates)
- Data completeness (any nulls, zeros, orphans)

### Barbell Right: Reasoning Review
- **Why are sims failing?** — Group revert reasons, identify patterns
- **Which pairs show signal?** — First sim-pass trades with actual_pnl > 0 are the seed of everything
- **Route type viability** — Direct vs triangular vs cross-dex, which show profit potential
- **Brain calibration** — Is the brain's score correlated with actual outcomes?
- **Graduation path** — What's blocking `/golive` and what would unblock it

## Conclusion

The constraint isn't tooling — it's data. None of these tools add value until we have clean trades with real actual_pnl values. The trade review skill ships now with SQL + Opus reasoning. Python tools layer in as data quality triggers are met.
