# NeroFlash Data Package — For ChatGPT Analysis

> Upload this file along with the CSV files to ChatGPT (Code Interpreter / Advanced Data Analysis).
> Then paste the prompt below to get started.

## What This Data Is

NeroFlash is a flash loan arbitrage bot running on Ethereum L2 chains (Base, Arbitrum, ZKsync). It scans DEX pools for price discrepancies, borrows tokens via Aave V3 flash loans, executes multi-step swaps, and captures the profit.

**Current state:** The bot has been running in PAPER MODE only (simulated trades). The smart contract has never been deployed, so no real trades have ever executed. All data represents detected opportunities and simulated outcomes.

**Data window:** 2026-03-18 to 2026-03-21 (~79 hours)

## Files Included

### Core Data (upload these)

| File | Rows | Description |
|------|------|-------------|
| `trades.csv` | 48,718 | Every paper trade detected. Key columns: `chain`, `timestamp`, `expected_pnl`, `gas_cost`, `flash_amount`, `detection_ms`, `fingerprint`, `brain_score`, `brain_confidence` |
| `route_decisions.csv` | 14,875 | Brain evaluation decisions. Key columns: `chain`, `recommendation`, `final_action`, `brain_score`, `score_confidence`, `regime`, `expected_profit_usd`, `gas_cost_usd` |
| `fingerprint_stats.csv` | 115 | Unique route patterns tracked. Key columns: `fingerprint`, `chain`, `attempts_24h`, `paper_accepts_24h`, `quarantine_status`, `avg_confidence` |
| `brain_actions.csv` | 101 | Brain quarantine/recovery actions. Key columns: `action_type`, `chain`, `fingerprint`, `reason` |
| `pairs.csv` | 48 | All seeded trading pairs. Key columns: `chain`, `dex_a`, `dex_b`, `token_in`, `token_out`, `status` |
| `system_state.csv` | 20 | System configuration key-value pairs |

### Small/Empty (optional)
| File | Rows | Description |
|------|------|-------------|
| `scanner_heartbeats.csv` | 3 | One heartbeat per chain |
| `agent_decisions.csv` | 1 | Single manual pause event |
| `daily_summary.csv` | 0 | Empty — never populated |

## Column Schema Reference

### trades.csv
- `id` — Auto-increment primary key
- `chain` — "arbitrum" or "base"
- `timestamp` — Unix epoch (seconds)
- `pair_id` — Always 0 (known bug — pair linkage broken)
- `route_type` — Always "direct" (two-pool arb)
- `flash_amount` — Flash loan size in wei (always 16666667000000000000 = 16.6667 ETH)
- `expected_pnl` — Simulated profit in USD
- `actual_pnl` — Always 0 (no contract deployed)
- `gas_cost` — Estimated gas in USD
- `flash_fee` — Aave flash fee in USD (~$25)
- `tx_hash` — Always empty (paper mode)
- `status` — Always "paper"
- `detection_ms` — Milliseconds from pool event to trade record
- `execution_ms` — Always 0 (paper mode)
- `block_number` — Block at detection time
- `fingerprint` — Route pattern identifier (e.g., "arbitrum|0xaddr1>0xaddr2|timeWindow|freshness|volume|spread")
- `brain_score` — Brain's score (0-1, mostly empty in this dataset)
- `brain_confidence` — Brain's confidence (0-1, mostly empty)
- `brain_decision` — Brain's decision (mostly empty — shadow mode)
- `brain_regime` — Market regime (mostly empty)

### route_decisions.csv
- `id` — Primary key
- `timestamp` — Unix epoch
- `chain` — "arbitrum" or "base"
- `fingerprint` — Route pattern identifier
- `regime` — "fast_market" or "normal"
- `brain_score` — Score 0-1
- `score_confidence` — Confidence 0-1
- `recommendation` — Brain's recommendation: "accept_paper", "reject", "quarantine_fingerprint", "deprioritize"
- `final_action` — What actually happened: "accept_paper" or "reject"
- `decision_source` — "brain" or "guardrail"
- `expected_profit_usd` — Expected profit in USD
- `gas_cost_usd` — Gas cost in USD
- `is_exploration` — Whether this was an exploration trade
- `trade_status` — Outcome status
- `actual_pnl` — Always 0

## Suggested Prompts

### Start with this:
```
I've uploaded NeroFlash arbitrage bot data from a 79-hour paper trading period.
Please analyze trades.csv and route_decisions.csv and give me:

1. A time-series chart of trades per hour, colored by chain
2. A histogram of expected_pnl values (with median and mean lines)
3. A scatter plot of detection_ms vs expected_pnl
4. Summary statistics table for each chain
5. The distribution of expected_pnl by time-of-day (hourly buckets)
```

### Follow-up analyses:
```
- Show me the top 20 fingerprints by total expected_pnl and number of occurrences
- Plot brain_score vs expected_profit_usd from route_decisions.csv
- What's the correlation between detection_ms and expected_pnl?
- Show hourly opportunity volume overlaid with typical crypto market hours
- Create a heatmap of opportunities by hour-of-day and day-of-week
- What percentage of opportunities exceed $100 expected profit?
- Compare Arbitrum vs Base profitability distributions side by side
- If we could capture 50% of detected opportunities, what would daily revenue look like?
```

## Important Context for Analysis

1. **All PnL is simulated.** No real trades executed. The `expected_pnl` represents what the scanner calculated the profit would be.
2. **The $25 flash fee is already deducted** from `expected_pnl` in trades.csv. Gas is NOT deducted.
3. **pair_id is always 0** — ignore this column. Use `fingerprint` for route identity.
4. **brain_score/confidence are mostly empty** in trades.csv because the Brain was in shadow mode and didn't write back to trade rows.
5. **route_decisions.csv** has the brain data — join on `fingerprint` + approximate `timestamp` if needed.
6. **Timestamps are Unix epoch seconds.** Convert with: `pd.to_datetime(df['timestamp'], unit='s')`
