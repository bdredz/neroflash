# Trade Review Skill

> Barbell strategy: deterministic audit (left) + reasoning review (right).
> Phase-aware: adapts queries to current system phase (paper-collecting, paper-ready, live).

## Execution Steps

### Step 1: Pull Data from VPS

SSH to VPS and run these SQL queries against the production database. Run all queries in a single SSH command for efficiency.

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 'sqlite3 -json /home/ubuntu/data/neroflash.db "
-- 1. Trade volume by chain and status (last 24h)
SELECT chain, status, COUNT(*) as count,
  ROUND(SUM(actual_pnl), 4) as totalPnl,
  ROUND(AVG(actual_pnl), 4) as avgPnl,
  ROUND(SUM(gas_cost), 4) as totalGas,
  ROUND(SUM(flash_fee), 4) as totalFlashFee
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400)
  AND status IN ('paper','paper_reverted','success','reverted','failed')
GROUP BY chain, status;

-- 2. Route type breakdown (last 24h)
SELECT route_type,
  COUNT(*) as total,
  SUM(CASE WHEN status = 'paper' AND actual_pnl > 0 THEN 1
           WHEN status = 'success' THEN 1 ELSE 0 END) as wins,
  ROUND(AVG(actual_pnl), 4) as avgPnl,
  ROUND(AVG(gas_cost), 4) as avgGas,
  ROUND(AVG(flash_fee), 4) as avgFlashFee
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400)
  AND status IN ('paper','paper_reverted','success','reverted','failed')
GROUP BY route_type;

-- 3. Top pairs by sim-pass count (graduation candidates)
SELECT t.pair_id, p.token_in, p.token_out, p.chain,
  COUNT(*) as total,
  SUM(CASE WHEN t.status = 'paper' THEN 1 ELSE 0 END) as simPass,
  SUM(CASE WHEN t.status = 'paper_reverted' THEN 1 ELSE 0 END) as simFail,
  SUM(CASE WHEN t.actual_pnl > 0 THEN 1 ELSE 0 END) as profitable,
  ROUND(SUM(t.actual_pnl), 4) as totalPnl
FROM trades t
LEFT JOIN pairs p ON t.pair_id = p.id
WHERE t.timestamp >= (strftime('%s','now') - 86400)
  AND t.status IN ('paper','paper_reverted')
GROUP BY t.pair_id
ORDER BY simPass DESC
LIMIT 15;

-- 4. Brain decision distribution (last 24h)
SELECT brain_decision, brain_regime,
  COUNT(*) as count,
  ROUND(AVG(brain_score), 4) as avgScore,
  ROUND(AVG(brain_confidence), 4) as avgConfidence
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400)
  AND status IN ('paper','paper_reverted')
GROUP BY brain_decision, brain_regime;

-- 5. Sim revert reasons - fingerprint patterns (last 24h)
SELECT fingerprint,
  COUNT(*) as total,
  SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as reverts,
  SUM(CASE WHEN status = 'paper' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
  ROUND(SUM(actual_pnl), 4) as totalPnl
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400)
  AND fingerprint != '' AND fingerprint IS NOT NULL
  AND status IN ('paper','paper_reverted')
GROUP BY fingerprint
HAVING total >= 3
ORDER BY reverts DESC
LIMIT 20;

-- 6. Data completeness check
SELECT
  COUNT(*) as totalTrades,
  SUM(CASE WHEN brain_score IS NULL THEN 1 ELSE 0 END) as nullBrainScore,
  SUM(CASE WHEN brain_decision IS NULL OR brain_decision = '' THEN 1 ELSE 0 END) as nullBrainDecision,
  SUM(CASE WHEN pair_id = 0 AND route_type != 'triangular' THEN 1 ELSE 0 END) as orphanedTrades,
  SUM(CASE WHEN status = 'paper' AND actual_pnl = 0 THEN 1 ELSE 0 END) as integrityViolations,
  SUM(CASE WHEN expected_pnl = 0 AND status = 'paper' THEN 1 ELSE 0 END) as zeroExpectedPnl
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400);

-- 7. Graduation progress per chain (all time, post-archive)
SELECT chain,
  COUNT(*) as totalPaper,
  SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
  SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simFail,
  SUM(CASE WHEN actual_pnl > 0 THEN 1 ELSE 0 END) as profitable,
  ROUND(CAST(SUM(CASE WHEN actual_pnl > 0 THEN 1 ELSE 0 END) AS REAL) / NULLIF(SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END), 0) * 100, 1) as winRatePct
FROM trades
WHERE status IN ('paper','paper_reverted')
GROUP BY chain;

-- 8. Latest trade-ops-auditor results
SELECT value FROM system_state WHERE key = 'trade_ops_audit_latest';
SELECT value FROM system_state WHERE key = 'trade_ops_audit_daily';

-- 9. Hourly trade flow (last 24h) for pattern detection
SELECT
  strftime('%H', datetime(timestamp, 'unixepoch')) as hour,
  COUNT(*) as total,
  SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
  SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simFail
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400)
  AND status IN ('paper','paper_reverted','success','reverted','failed')
GROUP BY hour
ORDER BY hour;

-- 10. Cost structure analysis (last 24h)
SELECT
  chain,
  ROUND(AVG(gas_cost), 4) as avgGas,
  ROUND(MAX(gas_cost), 4) as maxGas,
  ROUND(AVG(flash_fee), 4) as avgFlashFee,
  ROUND(AVG(expected_pnl), 4) as avgExpectedPnl,
  ROUND(AVG(CASE WHEN actual_pnl > 0 THEN actual_pnl ELSE NULL END), 4) as avgWinPnl,
  ROUND(AVG(flash_amount), 4) as avgFlashAmount
FROM trades
WHERE timestamp >= (strftime('%s','now') - 86400)
  AND status IN ('paper','paper_reverted')
GROUP BY chain;
"'
```

### Step 2: Barbell Left — Deterministic Audit

Using the data from Step 1, produce a structured deterministic report covering:

1. **Trade Pipeline Health**: Are routes flowing to trades? Any chain with zero trades in 24h?
2. **Sim Pass/Fail Ratio**: Per-chain breakdown. What % of paper trades pass simulation?
3. **Per-Chain / Per-Route-Type / Per-Pair Breakdown**: Volume, win rates, P&L
4. **Cost Structure**: Gas vs flash fee vs profit — are costs eating potential profits?
5. **Brain Decision Distribution**: Accept/reject/quarantine rates, score distribution by regime
6. **Data Completeness**: Null scores, orphaned trades, integrity violations (paper with actual_pnl=0)
7. **Graduation Progress**: How close is each chain to `/golive` threshold (50 sim-pass trades, 8% win rate)?
8. **Trade-Ops Auditor Status**: Pull latest results from system_state, flag any WARN/FAIL/CRITICAL

Format this section as a clean table/list. No interpretation — just numbers.

### Step 3: Barbell Right — Reasoning Review

Using the same data, apply deep reasoning to answer these questions:

1. **Why are sims failing?** Group revert patterns by fingerprint. Are specific route types or pairs consistently reverting? Is it a systematic issue (contract, gas estimation) or market-driven (slippage, timing)?

2. **Which pairs show signal?** Identify the first sim-pass trades with actual_pnl > 0. These are the seed of everything — call them out explicitly. Are there patterns in the winning pairs (token types, DEXes, flash amounts)?

3. **Route type viability**: Direct vs triangular vs cross-dex — which show profit potential? Which are consistently unprofitable and should be investigated?

4. **Brain calibration**: Is the brain's score correlated with actual outcomes? Do high-score trades win more? Are quarantines justified?

5. **Graduation path**: What specifically blocks `/golive`? How many more trades needed? What's the projected timeline at current trade velocity? What would accelerate it?

6. **Hourly patterns**: Are there time-of-day patterns in trade success? Low-activity hours with higher win rates?

7. **Actionable recommendations**: Rank the top 3 highest-ROI actions the operator could take right now to improve performance.

### Step 4: Write Report

Write the full report to `docs/analysis/YYYY-MM-DD-trade-review.md` using today's date. Format:

```markdown
# Trade Review — YYYY-MM-DD

> Generated: [timestamp]
> Phase: [paper-collecting | paper-ready | live]
> Period: Last 24 hours

## Deterministic Audit

[Step 2 output]

## Reasoning Review

[Step 3 output]

## Key Metrics Snapshot

| Metric | Value |
|--------|-------|
| Total trades (24h) | |
| Sim pass rate | |
| Win rate (sim-pass) | |
| Graduation progress (Base) | X/50 trades, Y% win rate |
| Graduation progress (Arb) | X/50 trades, Y% win rate |
| Trade-ops audit status | X pass / Y warn / Z fail |

## Recommendations

[Ranked list from Step 3.7]
```

### Step 5: Summary

Output a concise chat summary with:
- One-line health verdict
- Key numbers (trade count, sim pass rate, win rate, graduation %)
- Top recommendation
- Link to the full report file
