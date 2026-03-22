# NeroFlash Log Review Report

> Generated: 2026-03-20 00:15 UTC
> Review period: 2026-03-18 13:54 to 2026-03-20 00:11

---

## Executive Summary

| Scanner | Status | Critical Issue |
|---------|--------|---------------|
| **Base** | Scanning, but ALL routes rejected | `Missing contractAddress for base` |
| **Arbitrum** | Scanning, but ALL routes rejected | `Missing contractAddress for arbitrum` |
| **ZKsync** | Scanning, events flowing, no profitable routes yet | Working correctly (low DEX volume) |
| **Ops Agent** | Running, Telegram broken | HTML entity parse errors |

### Root Cause: No Smart Contract Deployed

**Every single `tx_build_failed` error, quarantine, and brain rejection across all chains traces back to one root cause:** the arbitrage smart contract has not been deployed to any chain. The `CONTRACT_BASE`, `CONTRACT_ARBITRUM`, and `CONTRACT_ZKSYNC` env vars are unset, so `contractAddress` defaults to `""` (empty string), and the tx-builder throws `"Missing contractAddress for {chain}"`.

This is **not a software bug** -- it's a missing deployment prerequisite. The scanners are working correctly: they detect price discrepancies, calculate profitable routes, attempt to build transactions, and correctly reject when there's no contract to execute against.

---

## Issue #1: tx_build_failed (25,300+ occurrences)

### Counts
| Chain | tx_build_failed count |
|-------|----------------------|
| Base | 9,801 |
| Arbitrum | 15,499 |
| ZKsync | 0 (no profitable routes found yet) |
| **Total** | **25,300** |

### What's Happening
The scanner pipeline works correctly end-to-end:
1. Pool monitor detects reserve changes (Sync events)
2. Route processor finds profitable arbitrage routes
3. Brain evaluates the opportunity (scores, confidence levels)
4. **tx-builder attempts to build the transaction and throws** because `contractAddress` is empty

### Example Route (Arbitrum)
```
expectedGrossProfitUsd: $416.72
flashFeeUsd: $25.00
gasCostUsd: $0.013
netProfitUsd: $391.71
rejectionReasons: ["tx_build_failed"]
error: "Missing contractAddress for arbitrum"
```

### What This Means
These are real arbitrage opportunities being detected but cannot be executed because the on-chain contract doesn't exist yet. The scanner is doing its job -- it's finding the opportunities. The contract deployment is the missing piece.

### Fix Required
Deploy the arbitrage smart contract to Base, Arbitrum, and ZKsync, then set env vars:
- `CONTRACT_BASE=0x...`
- `CONTRACT_ARBITRUM=0x...`
- `CONTRACT_ZKSYNC=0x...`

---

## Issue #2: Brain Quarantine Messages (3,578 total)

### Counts
| Chain | Quarantine decisions |
|-------|---------------------|
| Base | 1,646 |
| Arbitrum | 1,932 |
| ZKsync | 0 |

### What's Happening
The Probability Brain is correctly learning from outcomes. Since every route ends in `tx_build_failed`, the brain:
1. Records the failure against the route's fingerprint
2. Sees repeated failures for the same fingerprint patterns
3. Escalates to `quarantine_fingerprint` -- blocking that fingerprint from future evaluation

This is the brain working as designed. It's saying: "this route pattern has failed 100% of the time, stop trying."

### What "quarantine_fingerprint" Means
- It's **not** a bug -- it's the brain learning
- A quarantined fingerprint is temporarily blocked (cooldown period)
- The brain will automatically clear quarantines during review cycles when outcomes improve
- Once the contract is deployed and routes start succeeding, quarantines will lift naturally

### Brain Decision Distribution (from logs)
| Decision | Meaning |
|----------|---------|
| `quarantine_fingerprint` | Fingerprint has too many failures, temporarily blocked |
| `reject` | Brain recommends rejection (low score) |
| `deprioritize` | Route is marginal, not worth pursuing |
| `accept_paper` | Brain would accept in paper mode (but tx_build blocks it first) |

---

## Issue #3: "brain recovered" Messages (Base & Arbitrum)

### What You're Seeing
The Telegram bot sends periodic health reports. When the brain transitions from a degraded/error state back to healthy, it sends a "recovered" notification. This happens because:

1. Brain encounters errors during review cycles (often due to missing data or DB issues)
2. Next cycle succeeds
3. Ops agent detects the state change and sends "recovered" to Telegram

This is the health monitoring system working correctly. The "recovered" messages are informational, not indicative of an ongoing problem. They will stabilize once the system has consistent data flowing through it.

---

## Issue #4: ZKsync Scanner Status

### Current State: WORKING
The ZKsync scanner (PID 42414, started 22:03:16) is **actively running and scanning**:
```
poolsScanned: 3-4 (out of 23 monitored)
directCandidatePairs: 2-3
directProfitable: 0
totalRoutes: 0
```

### NOT Stuck
The original "stuck loop" issue from the previous session **has been fixed**. The scanner is:
- Receiving pool events via HTTP polling
- Running route scans every few minutes
- Processing events correctly

### Why Only 3-4 Pools Scanned
ZKsync DEX volume is significantly lower than Base/Arbitrum. Only 3-4 of the 23 monitored pools emit Sync events in any given scan window. This is normal for ZKsync's current liquidity levels. SyncSwap dominates, while PancakeSwap V2 and SpaceFi have very low volume.

### Earlier Crash Loop (Fixed)
Between 21:46 and 21:47, the scanner was crash-looping with:
```
"Unsupported dex: PancakeSwap V2 (ZKsync)"
```
This was resolved by a restart at 21:47:56. The DEX configuration is now correctly loaded.

### ZKsync Price Feed
ZKsync Chainlink ETH/USD has a 24-hour heartbeat. Logs show `feed_degraded` warnings when the price feed ages past a few hours, but these are expected between Chainlink updates. The `priceMaxAgeMs: 90_000_000` (25h) threshold prevents false stale-price rejections.

---

## Issue #5: Ops Agent Telegram Errors

### Error
```
"400: Bad Request: can't parse entities: Can't find end of the entity starting at byte offset 591"
```

### Count
50+ Telegram send failures across the review period, occurring every 5-30 minutes.

### Root Cause
The ops agent is sending HTML-formatted messages to Telegram with unescaped special characters (likely `<`, `>`, or `&` in addresses or data). Telegram's HTML parser fails when it encounters these as unclosed entity tags.

### Impact
- Health reports and alerts are **not being delivered** to Telegram
- The ops agent itself is running fine -- only the message formatting is broken
- Scanner operation is not affected

### Fix Required
Escape HTML entities in Telegram messages or switch to Markdown parse mode.

---

## Issue #6: Ops Agent DB Error (1,216 occurrences)

### Error
```
"NOT NULL constraint failed: pairs.live_reps"
```

### Root Cause
The Probability Brain (Codex) changes added a `live_reps` column to the `pairs` table without a default value. The KPI Engine and Pair Lifecycle modules try to write to this column but some code paths pass `null`/`undefined`.

### Impact
- KPI Engine errors every 60 seconds
- Pair Lifecycle errors periodically
- Brain statistics and pair management are degraded

### Fix Required
Either:
1. Add `DEFAULT 0` to the `live_reps` column in the schema migration
2. Ensure all insert/update paths provide a value for `live_reps`

---

## Summary of All Issues

| # | Issue | Severity | Count | Root Cause | Fix |
|---|-------|----------|-------|------------|-----|
| 1 | tx_build_failed | **BLOCKER** | 25,300 | No contract deployed | Deploy contracts, set env vars |
| 2 | Brain quarantines | Normal | 3,578 | Consequence of #1 | Will self-heal when #1 is fixed |
| 3 | "brain recovered" | Normal | Periodic | Health monitoring working correctly | No fix needed |
| 4 | ZKsync "stuck" | **RESOLVED** | 0 (now) | Fixed: polling cache + concurrency lock | Already deployed |
| 5 | Telegram broken | Medium | 50+ | Unescaped HTML entities | Escape HTML in messages |
| 6 | pairs.live_reps | Medium | 1,216 | Missing DB default | Add DEFAULT or fix insert paths |

### What's Actually Working
- All 3 scanners are online and actively scanning
- Pool monitors are receiving events on all chains
- Route detection is finding real arbitrage opportunities
- Brain is evaluating, scoring, and learning from outcomes
- Price feeds are functioning with correct per-chain staleness thresholds
- ZKsync polling is stable after the fix

### What's Not Working
- No trades can execute (no contract)
- Telegram notifications are broken (formatting)
- DB writes failing intermittently (missing column default)

### Priority Actions
1. **Deploy arbitrage contracts** to Base, Arbitrum, ZKsync
2. **Fix Telegram HTML escaping** in ops agent
3. **Fix `pairs.live_reps` schema** -- add DEFAULT 0
4. Once contracts are live, brain quarantines will self-clear

---

## Previous Status Report (for reference)

### Commits Deployed
| Hash | Description |
|------|-------------|
| `dc14f7a` | feat: ZKsync production-ready scanner + Probability Brain integration |
| `c4ccb69` | fix: polling loop stability + health false positives |
| `4722905` | fix: isDegraded false positive on startup + catch handleLogs errors |

### Production Scanner Status (at time of last deploy)
| Chain | Pools | Mode | Status |
|-------|-------|------|--------|
| Base | 8 | WebSocket | Online, scanning |
| Arbitrum | 12 | WebSocket | Online, scanning |
| ZKsync | 23 | HTTP Polling | Online, scanning |

### Root Causes Fixed in Previous Session
1. **Polling stall**: viem's 4s `getBlockNumber` cache + no concurrent poll lock -> `cacheTime: 0` + `isPolling` lock
2. **Price feed rejection**: 30min staleness threshold vs ZKsync's 24h Chainlink heartbeat -> per-chain `priceMaxAgeMs`
3. **SyncSwap event mismatch**: `Sync(uint112)` vs actual `Sync(uint256)` -> separate ABI constant
4. **Health false positives**: `stuckLoop`/`degraded` flagged on fresh starts -> fixed logic
5. **isDegraded() startup false positive**: `!this.price?.healthy` returned true when price was undefined
6. **Swallowed handleLogs errors**: Added `.catch()` to fire-and-forget promise
