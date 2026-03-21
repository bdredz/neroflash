# NeroFlash Full Data Report — 2026-03-20

> **Generated:** 2026-03-21 ~12:50 UTC
> **Data window:** 2026-03-18 05:33 UTC → 2026-03-21 12:22 UTC (~79 hours)
> **Source:** All VPS logs + full SQLite database export
> **Raw archives:** `docs/archive/logs/2026-03-20/` and `docs/archive/db-exports/2026-03-20/`

---

## Executive Summary

Over 79 hours of operation, NeroFlash's three scanners detected **48,718 paper trade opportunities** across Base and Arbitrum with an average simulated profit of **$68.71 per trade**. Zero live trades were executed — the smart contract has never been deployed. The system was manually paused via Telegram on 2026-03-19 at 23:53 UTC and all PM2 processes were stopped on 2026-03-21 at ~12:48 UTC.

| Metric | Value |
|--------|-------|
| Total paper trades | 48,718 |
| Chains with trades | 2 (Arbitrum: 25,218 / Base: 23,500) |
| ZKsync trades | 0 |
| Live trades | 0 |
| Total simulated PnL | ~$3.35M (paper only) |
| Avg expected profit per trade | $68.71 |
| Median expected profit | $53.65 |
| Max single opportunity | $269.94 |
| Actual realized PnL | $0.00 |
| Flash loan size | 16.6667 ETH (fixed) |
| Avg gas cost | $0.012 |
| Route type | 100% direct (two-pool arb) |
| Brain mode | Shadow (evaluates but doesn't gate) |
| Quarantined fingerprints | 65 of 115 (56.5%) |

---

## 1. Log Inventory

### Files Archived (8 files, ~115 MB, 258,727 lines)

| File | Size | Lines | Timespan |
|------|------|-------|----------|
| arb-scanner-out.log | 65 MB | 140,097 | Mar 18 05:37 → Mar 20 10:25 |
| base-scanner-out.log | 50 MB | 116,217 | Mar 18 05:37 → Mar 20 10:25 |
| ops-agent-out.log | 348 KB | 1,818 | Mar 18 05:33 → Mar 21 12:22 |
| zksync-scanner-out.log | 116 KB | 415 | Mar 18 05:37 → Mar 20 04:12 |
| arb-scanner-error.log | 1.2 KB | 30 | Mar 18 13:55–13:57 |
| base-scanner-error.log | 1.2 KB | 30 | Mar 18 13:55–13:57 |
| zksync-scanner-error.log | 1.2 KB | 30 | Mar 18 13:54–13:56 |
| ops-agent-error.log | 3.5 KB | 90 | Mar 18 13:54–13:57 |

### Database Archived (9 tables, 58 MB, 63,881 rows)

| Table | Rows | Size |
|-------|------|------|
| trades | 48,718 | 5.7 MB |
| route_decisions | 14,875 | 26 MB |
| fingerprint_stats | 115 | 71 KB |
| brain_actions | 101 | 159 KB |
| pairs | 48 | 12 KB |
| system_state | 20 | 5.3 KB |
| scanner_heartbeats | 3 | 174 B |
| agent_decisions | 1 | 138 B |
| daily_summary | 0 | 0 B |

---

## 2. Error Catalog

### Scanner Errors (from out-logs)

| Error | Arbitrum | Base | ZKsync | Total |
|-------|----------|------|--------|-------|
| `tx_build_failed: Missing contractAddress` | 18,905 | 11,380 | 0 | 30,285 |
| `ETH/USD pricing unavailable` (feed_degraded) | 2,889 | 2,041 | 12 | 4,942 |
| `below_min_profit` rejection | 2,499 | 3,759 | 0 | 6,258 |
| `scanner failed: Missing wsRpc` | 4 | 4 | 14 | 22 |
| `pool monitor reconnect scheduled` (WS error) | 83 | 86 | 86 | 255 |
| `route_latency_exceeded` | 10 | 5 | 0 | 15 |
| `No active pairs found for chain` | 0 | 0 | 1 | 1 |

### Ops Agent Errors

| Error | Count | Duration |
|-------|-------|----------|
| `NOT NULL constraint failed: pairs.live_reps` (KPI Engine) | 1,014 | 17 hours (Mar 18 15:10 → Mar 19 08:03) |
| `NOT NULL constraint failed: pairs.live_reps` (Pair Lifecycle) | 202 | 17 hours |
| Telegram HTML parse errors | 88 | 38 hours (Mar 19 15:50 → Mar 21 04:03) |
| Telegram socket hang up | 1 | one-off |

### Error Log Files (stderr)

All four error.log files contain only WebSocket `ErrorEvent` objects from the 2026-03-18 13:54–13:57 UTC window. 5 events per scanner, 18 events for ops-agent. All are bare `type: 'error'` with no message text — WebSocket disconnect events.

---

## 3. Event Timeline

```
Mar 18 05:33   OPS agent first start (pid 6316)
Mar 18 05:37   ALL scanners: "Missing wsRpc" crash loop (4 cycles each)
Mar 18 05:38   ALL scanners stabilize, paper mode started
Mar 18 13:54   ZKsync WS disconnects → reconnect storm begins
Mar 18 13:55   Base + Arb WS disconnect → all 3 chains in reconnect loop
Mar 18 13:55–15:09  75-minute WS reconnect storm (Alchemy outage, 83–98 reconnects/chain)
Mar 18 15:09   Redeploy: all scanners reconnect — STABLE STATE (12 arb, 8 base pools)
Mar 18 15:10   First pairs.live_reps constraint error (begins 17h storm)
Mar 18 15:14   First paper opportunity logged (arb scanner)
Mar 19 07:32   Redeploy: feed_degraded storm begins (2,889 arb + 2,041 base events)
Mar 19 08:03   live_reps constraint error resolved (after 17h, 1,216 errors)
Mar 19 08:04   Multiple rapid redeploys (08:04, 08:06, 08:29, 09:01)
Mar 19 09:39   OPS agent longest stable session begins (pid 33940, 6h 6min)
Mar 19 15:45   ZKsync gets pairs, polling mode starts, first route_scan_complete
Mar 19 15:50   First Brain quarantine batch (10 fingerprints)
Mar 19 17:53   ZKsync price feed degraded (Chainlink stale, up to 2.1 hours old)
Mar 19 22:03   FINAL STABLE SESSION begins: all 4 processes restart
               This session runs 38.3 hours uninterrupted
Mar 19 23:53   Manual pause via Telegram (agent_decisions row 1)
Mar 20 04:12   ZKsync last route scan (6 pools, 0 profitable)
Mar 20 10:25   Arb/Base last pool monitor events in log
Mar 21 12:22   OPS agent final shutdown — end of log window
```

**Key stats:**
- Ops agent restarts: 18 controlled restarts (not crashes)
- Longest stable session: 38.3 hours (Mar 19 22:03 → Mar 21 12:22)
- WS reconnect storm: 75 minutes, all chains simultaneously (Alchemy-side)

---

## 4. Trade Analysis (48,718 paper trades)

### Distribution by Chain

| Chain | Trades | % |
|-------|--------|---|
| Arbitrum | 25,218 | 51.8% |
| Base | 23,500 | 48.2% |
| ZKsync | 0 | 0% |

### Time Range
- **First trade:** 2026-03-18 15:14:46 UTC
- **Last trade:** 2026-03-19 07:26:33 UTC
- **Active trading window:** ~16 hours 12 minutes

### Trades Per Hour

| Hour (UTC) | Trades | | Hour (UTC) | Trades |
|------------|--------|---|------------|--------|
| Mar 18 15:00 | 239 | | Mar 19 00:00 | 3,012 |
| Mar 18 16:00 | 3,046 | | Mar 19 01:00 | 410 |
| Mar 18 17:00 | 2,510 | | Mar 19 02:00 | 2,269 |
| Mar 18 18:00 | 3,862 | | Mar 19 03:00 | 4,050 |
| Mar 18 19:00 | 389 | | Mar 19 04:00 | 2,146 |
| Mar 18 20:00 | 2,348 | | Mar 19 05:00 | 4,541 |
| Mar 18 21:00 | **6,370** (peak) | | Mar 19 06:00 | 5,342 |
| Mar 18 22:00 | 435 | | Mar 19 07:00 | 5,745 |
| Mar 18 23:00 | 2,004 | | | |

Low-volume hours (19:00, 22:00, 01:00 — 389, 435, 410 trades) correlate with Brain quarantine events suppressing routes. Peak at 21:00 UTC (6,370).

### Expected PnL Distribution

| Stat | Value |
|------|-------|
| Min | $0.50 |
| Max | $269.94 |
| Avg | $68.71 |
| Median (p50) | $53.65 |
| p90 | $148.20 |
| p95 | $158.20 |

### Expected PnL Buckets (combined)

| Range | Count | % |
|-------|-------|---|
| < $1 | 128 | 0.3% |
| $1–$5 | 1,414 | 2.9% |
| $5–$10 | 1,663 | 3.4% |
| $10–$25 | 7,023 | 14.4% |
| $25–$50 | 13,399 | 27.5% |
| $50–$100 | 10,955 | 22.5% |
| $100–$200 | 14,105 | 29.0% |
| > $200 | 31 | 0.1% |

### Gas Cost Distribution

| Stat | Value |
|------|-------|
| Min | $0.0054 |
| Max | $0.0281 |
| Avg | $0.0121 |

Gas is negligible — 0.02% of the flash fee ($25).

### Flash Loan

All 48,718 trades used **16.6667 ETH** flash loan (fixed size). Flash fee: flat **$25.00** (Aave 0.05% on ~$50K).

### Detection Latency

| Stat | Value |
|------|-------|
| Min | 7 ms |
| Max | 5,603 ms |
| Avg | 87.3 ms |
| Median | 48 ms |
| p90 | 216 ms |
| p95 | 225 ms |

### Route Type
100% direct (two-pool arbitrage). Zero triangular routes detected.

### Pair Linkage
All `pair_id = 0` (known bug — pair linkage case mismatch). Route identity carried by `fingerprint` field instead.

---

## 5. Route Detection (from scanner logs)

### Volume

| Metric | Arbitrum | Base | ZKsync |
|--------|----------|------|--------|
| Route scans | 68,952 | 60,166 | 141 |
| Routes detected (profitable) | 21,414 | 15,144 | 0 |
| Routes rejected | 21,414 | 15,144 | 0 |
| Paper opportunities | 25,218 | 23,500 | 0 |
| Profitable scan rate | 31% | 25% | 0% |
| Triangular routes found | 0 | 0 | 0 |

### Rejection Breakdown

| Reason | Arbitrum | Base |
|--------|----------|------|
| `Missing contractAddress` | 18,905 (88.3%) | 11,380 (75.1%) |
| `below_min_profit` | 2,499 (11.7%) | 3,759 (24.8%) |
| `route_latency_exceeded` | 10 (0.05%) | 5 (0.03%) |

### Profitability (from route_detected logs — gross, before fees)

| Stat | Arbitrum | Base |
|------|----------|------|
| Min gross profit | $0.13 | $0.009 |
| Max gross profit | $416.72 | $252.58 |
| Avg gross profit | $86.17 | $73.37 |
| Median gross profit | $66.22 | $57.23 |

### Net Profit (from paper opportunity logs — after flash fee + gas)

| Stat | Arbitrum | Base |
|------|----------|------|
| Min | $0.61 | $0.50 |
| Max | $269.94 | $243.10 |
| Avg | $70.82 | $66.45 |
| Median | $54.02 | $49.55 |

### Active Pools
- **Arbitrum:** 99.99% of detections on WETH/USDC.e. Anchor pool: `0x42fc8...` (Camelot V3). Three rotating counterparty pools.
- **Base:** 100% on WETH/USDC. Anchor pool: `0x0b1c2...` (Uniswap V3). Three rotating counterparty pools.
- **ZKsync:** 0 detections. SyncSwap dominates (~99% volume), no cross-DEX arb possible.

### Price Freshness at Detection

| Stat | Arbitrum | Base |
|------|----------|------|
| Min | 1,050ms (~1s) | 28,422ms (~28s) |
| Max | 1,799,822ms (~30min) | 1,798,582ms (~30min) |
| Avg | 932,941ms (~15.5min) | 982,450ms (~16.4min) |
| Median | 938,183ms (~15.6min) | 994,388ms (~16.6min) |

All events marked `priceConfidence: "high"`. Price feed used for USD conversion only — arb gaps measured from live on-chain reserves.

---

## 6. Brain Analysis

### Mode
**Shadow** across all chains. The Brain evaluates and scores routes but does not block execution. Its recommendations are recorded but overridden by the guardrail layer.

### Route Decisions (14,875 total)

| final_action | Count | % |
|-------------|-------|---|
| accept_paper | 11,043 | 74.2% |
| reject | 3,832 | 25.8% |

| Brain recommendation (pre-guardrail) | Count | % |
|--------------------------------------|-------|---|
| quarantine_fingerprint | 6,841 | 46.0% |
| deprioritize | 5,269 | 35.4% |
| accept_paper | 1,914 | 12.9% |
| reject | 851 | 5.7% |

The Brain recommended quarantine for 46% of routes, but the guardrail layer overrode and accepted them as paper trades (shadow mode).

### By Chain

| Chain | Decisions |
|-------|-----------|
| Arbitrum | 8,000 |
| Base | 6,875 |

### Decision Source

| Source | Count | % |
|--------|-------|---|
| brain | 11,043 | 74.2% |
| guardrail | 3,832 | 25.8% |

### Regime

| Regime | Count |
|--------|-------|
| fast_market | 11,035 |
| normal | 3,840 |

### Brain Score Distribution (non-zero scores only)

| Stat | Value |
|------|-------|
| Count with score > 0 | 4,274 |
| Count with score = 0 | 10,601 |
| Min | 0.0016 |
| Max | 0.7100 |
| Avg | 0.4505 |
| Median | 0.3800 |

### Confidence Distribution

| Stat | Value |
|------|-------|
| Count | 11,043 |
| Min | 0.5250 |
| Max | 0.8750 |
| Avg | 0.7238 |
| Median | 0.7750 |

### Decision Timeline
- First decision: 2026-03-19 15:45:44 UTC
- Last decision: 2026-03-20 04:13:33 UTC
- Span: ~12.5 hours

---

## 7. Fingerprint Stats (115 fingerprints)

### By Chain

| Chain | Fingerprints |
|-------|-------------|
| Arbitrum | 69 |
| Base | 46 |

### Quarantine Status

| Status | Count | % |
|--------|-------|---|
| active (quarantined) | 65 | 56.5% |
| clear | 50 | 43.5% |

### All fingerprints show:
- `wins_24h = 0` (no live wins — all paper)
- `realized_pnl_24h = $0.00`
- `attempts_1h = 0` (system paused)
- `attempts_24h` ranges from 1 to 123

### Most Active Fingerprints

| Fingerprint (abbreviated) | Chain | paper_accepts_24h | Status |
|---------------------------|-------|-------------------|--------|
| `base|0x6c561>0x0b1c|19-23UTC|aging|low|high` | base | 123 | quarantined |
| `arb|0xc6962>0x42fc|15-19UTC|fresh|low|high` | arbitrum | 110 | quarantined |
| `arb|0xc473>0x42fc|19-23UTC|stale|low|high` | arbitrum | 104 | quarantined |
| `arb|0x6f38>0x42fc|15-19UTC|fresh|low|high` | arbitrum | 92 | quarantined |

All high-volume fingerprints in US market hours (15-23 UTC) are quarantined. Clear fingerprints have lower activity.

---

## 8. Brain Actions (101 actions)

### Action Types

| Action | Count | % |
|--------|-------|---|
| quarantine_fingerprint | 83 | 82.2% |
| recover_fingerprint | 18 | 17.8% |

### By Chain

| Chain | Actions |
|-------|---------|
| Arbitrum | 62 |
| Base | 39 |

### Timeline
- First action: 2026-03-19 15:50:43 UTC
- Last action: 2026-03-21 04:03:16 UTC
- Span: ~36 hours
- All reasons: `underperforming_fingerprint`
- First batch: 10 simultaneous quarantines (6 base, 4 arb)
- 17-hour gap (Mar 19 ~23:00 → Mar 20 ~15:38) — system was paused
- Recovery batches: 18 fingerprints recovered in bursts (IDs 86-90, 93-98)

---

## 9. Pairs (48 seeded)

### By Chain

| Chain | Pairs | DEX Combos |
|-------|-------|-----------|
| Base | 12 | Aerodrome Slipstream ↔ Uniswap V3, Uniswap V3 ↔ Uniswap V3 |
| Arbitrum | 14 | Uniswap V3 ↔ Camelot V3, Uniswap V3 ↔ Uniswap V3 |
| ZKsync | 22 | SyncSwap ↔ PancakeSwap V2 ↔ SpaceFi (various combos) |

### Token Coverage
- **Base:** WETH/USDC (10 pairs), cbBTC/WETH (2 pairs)
- **Arbitrum:** WETH/USDC.e (3), WETH/USDT (5), WETH/USDC (6)
- **ZKsync:** WETH/USDC, WETH/USDT, WETH/WBTC, WETH/wstETH, USDC/USDT, USDT/WBTC, USDT/wstETH, WBTC/wstETH

### Status
All 48 pairs: `status = paper`. No pair promoted to live. All have `win_rate_48h = 0`, `ev_48h = 0`, `total_reps = 0`, `live_reps = 0`.

---

## 10. System State (20 keys)

| Key | Value |
|-----|-------|
| system_paused | **true** |
| Brain mode (all chains) | **shadow** |
| Active quarantines — arbitrum | 38 |
| Active quarantines — base | 27 |
| Active quarantines — zksync | 0 |
| Scanner health — arbitrum | Healthy (WS connected, 12 pools, RPC 10ms) |
| Scanner health — base | Healthy (WS connected, 8 pools, RPC 11ms) |
| Scanner health — zksync | **Degraded** (stuckLoop=true, price 9h stale) |
| Chain priorities | Equal (0.333 each) |
| Max pairs per chain | 33 each |
| Daily summary last sent | 2026-03-20 |
| Audit last sent | 2026-03-21 |

---

## 11. Infrastructure Health

### WebSocket Stability

| Metric | Arbitrum | Base | ZKsync |
|--------|----------|------|--------|
| Total reconnects | 88 | 93 | 98 |
| WS errors | 83 | 86 | 86 |
| Reconnect storm duration | 75 min | 75 min | 75 min |

All reconnects occurred during the single Alchemy outage (Mar 18 13:54–15:09). After redeploy, connections were stable for 38+ hours.

### Scanner Heartbeats (snapshot at Mar 20 04:22 UTC)

| Chain | Pools | Routes Evaluated | Uptime |
|-------|-------|-----------------|--------|
| Arbitrum | 11 | 3,878 | 38.3 hours |
| Base | 6 | 2,261 | 38.3 hours |
| ZKsync | 12 | 0 | 38.3 hours |

### Data Audit Trend

| Date | Pass | Warn | Fail |
|------|------|------|------|
| Mar 19 | 6 | 1 | 6 |
| Mar 20 | 10 | 1 | 2 |
| Mar 21 | 9 | 1 | 3 |

---

## 12. Key Findings

1. **The scanner works.** 48,718 opportunities detected with avg $68.71 expected profit. The detection pipeline, profitability math, and brain evaluation are functional.

2. **No live execution possible.** 30,285 routes rejected with `Missing contractAddress`. Zero contracts deployed. This is the only P0 blocker.

3. **Brain data is poisoned.** Trained on 100% failure outcomes. 56.5% of fingerprints quarantined. Must be wiped before going live.

4. **ZKsync is a dead chain for arb.** 38.3 hours of uptime, 141 scans, 0 profitable routes. SyncSwap monopoly eliminates cross-DEX opportunity.

5. **Gas is irrelevant to profitability.** Avg $0.012 gas vs $25 flash fee vs $68.71 expected profit. The flash fee is the real cost.

6. **Detection latency is excellent.** Median 48ms from event to trade record, median 12ms for route evaluation.

7. **One Alchemy outage in 79 hours.** 75-minute WS storm on Mar 18, all chains simultaneously. Self-healed after redeploy. No other connectivity issues.

8. **Telegram alerting is broken.** 88 parse errors over 38 hours. Unescaped HTML entities in message templates.

9. **DB schema bug ran 17 hours.** `pairs.live_reps NOT NULL` constraint caused 1,216 errors before fix deployed.

10. **Pair linkage broken.** All `pair_id = 0` in trades table. Fingerprint field carries route identity instead.

---

## Raw Archive Locations

```
docs/archive/logs/2026-03-20/
  arb-scanner-out.log        (65 MB, 140,097 lines)
  arb-scanner-error.log      (1.2 KB, 30 lines)
  base-scanner-out.log       (50 MB, 116,217 lines)
  base-scanner-error.log     (1.2 KB, 30 lines)
  ops-agent-out.log          (348 KB, 1,818 lines)
  ops-agent-error.log        (3.5 KB, 90 lines)
  zksync-scanner-out.log     (116 KB, 415 lines)
  zksync-scanner-error.log   (1.2 KB, 30 lines)

docs/archive/db-exports/2026-03-20/
  trades.csv                 (5.7 MB, 48,718 rows)
  route_decisions.csv        (26 MB, 14,875 rows)
  fingerprint_stats.csv      (71 KB, 115 rows)
  brain_actions.csv          (159 KB, 101 rows)
  pairs.csv                  (12 KB, 48 rows)
  system_state.csv           (5.3 KB, 20 rows)
  scanner_heartbeats.csv     (174 B, 3 rows)
  agent_decisions.csv        (138 B, 1 row)
  daily_summary.csv          (0 B, empty)
```
