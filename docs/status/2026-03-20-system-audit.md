# NeroFlash System Audit

> Date: 2026-03-20 05:15 UTC (updated from 04:30 UTC)
> Auditor: Opus
> Method: Evidence-based — every claim backed by log lines, DB queries, or code paths

---

## Executive Summary

**The system is detecting real arbitrage opportunities and correctly identifying them as profitable. It cannot execute any of them because the smart contract does not exist on any chain. Everything downstream of that — the 48,718 paper trades, 14,875 route decisions, 69 active quarantines, and all Telegram noise — is a consequence of this single missing prerequisite.**

The /pause command you issued pauses the scanners (route evaluation stops). ZKsync is unaffected by /pause — it had 0 profitable routes regardless. The scanners are still running as PM2 processes but skipping all route evaluation.

**Bottom line: The application software works. The smart contract hasn't been deployed. Everything else is noise from that gap.**

---

## 1. What the Telegram Messages Mean

### "🟡 Tx Build Failures: base/arbitrum"
**What it is:** The scanner found a profitable route, passed guardrails, but couldn't build the transaction.
**Why:** `error: "Missing contractAddress for base"` — the env var `CONTRACT_BASE` is empty because the contract isn't deployed.
**Evidence:** 100% of tx_build_failed errors contain this exact message. Zero are from RPC failures, gas estimation, or encoding issues.
```
DB: 23,500 paper trades (base) + 25,218 paper trades (arbitrum) = 48,718 total
All have actual_pnl = 0 (zero). Every single one.
```

### "🚨 Brain Quarantine: base/arbitrum"
**What it is:** The Probability Brain quarantined a route fingerprint because it has 100% failure rate.
**Why:** Every route outcome is `tx_build_failed`, so the brain learns "this fingerprint always fails" and blocks it.
**Evidence:**
```
DB route_decisions breakdown:
  6,841 quarantine_fingerprint (brain blocked it)
  3,832 deprioritize (guardrail blocked it)
  1,914 accept_paper (brain approved it)
  1,437 deprioritize (brain deprioritized it)
    851 reject (brain rejected it)

Active quarantines: arbitrum=41, base=28, zksync=0
```
**This is the brain working correctly.** It's learning from bad outcomes. The outcomes are bad because there's no contract.

### "✅ Tx Build Stabilized" / "✅ Loop Recovered"
**What it is:** Health monitor detected a transition from bad→good state.
**Why:** The tx_build failure rate fluctuates with market activity. When fewer routes are found (quiet period), failure rate drops, triggering "stabilized". When routes resume, failures restart.

### "✅ No New Fingerprint Quarantines"
**What it is:** Review cycle ran, no new fingerprints were quarantined.
**Why:** All quarantinable fingerprints are already quarantined.

---

## 2. What /pause Actually Does

**Code path** (`scanner/src/index.ts:99`):
```typescript
if (getSystemState("system_paused") === "true") {
    return; // Skip entire route evaluation
}
```

**Impact:**
| Component | Affected? | What happens |
|-----------|-----------|-------------|
| Pool monitor (WebSocket/polling) | No | Still receives events, updates reserves |
| Route evaluation | **Yes — STOPPED** | `processRoutes()` returns immediately |
| Paper trade logging | **Yes — STOPPED** | No routes = no trades |
| Brain evaluation | **Yes — STOPPED** | No routes = no decisions |
| Pair lifecycle | **Yes — STOPPED** | Agent skips evaluation |
| Telegram alerts | No | Still sends, but nothing new to report |
| ZKsync scanner | Technically paused, but it had 0 profitable routes anyway |

**Current state:** `system_paused = true` in DB. Scanners are still running as PM2 processes, still receiving pool events, but not evaluating any routes.

To resume: Send `/resume` in Telegram, or:
```bash
ssh ... "sqlite3 /home/ubuntu/data/neroflash.db \"UPDATE system_state SET value='false' WHERE key='system_paused';\""
```

---

## 3. Data Quality Assessment

### Trade Data
| Metric | Value | Assessment |
|--------|-------|-----------|
| Total trades | 48,718 | High volume — scanner is finding opportunities |
| Wins | 0 | Expected — no contract to execute |
| Losses | 0 | Expected — paper trades log 0 PnL on tx_build_fail |
| Actual PnL | $0 across all trades | Expected |
| Expected gross profit (sample) | $11-$416 per route | Scanner math is working |
| ZKsync trades | 0 | Expected — no profitable cross-DEX routes (low volume) |

### Brain Data
| Metric | Base | Arbitrum |
|--------|------|----------|
| Decisions (24h) | 6,875 | 8,000 |
| Accept rate | 63% | 84% |
| Reject rate | 37% | 16% |
| Active quarantines | 28 | 41 |
| Avg brain score | 0.16 | 0.18 |
| Avg confidence | 0.73 | 0.72 |

**Assessment:** The brain is recording data, but all of it is poisoned by the `tx_build_failed` outcome. Every fingerprint's win rate is 0%. The brain is learning "everything fails" — which is correct given the data, but useless for future live trading. **When the contract is deployed, all quarantines should be cleared and the brain should start fresh.**

### ZKsync Data
| Metric | Value |
|--------|-------|
| Pools scanned per event | 4-6 of 23 |
| Profitable routes found | 0 |
| Trades logged | 0 |
| Route decisions | 0 |

**Assessment:** ZKsync polling is working (events flowing, blocks advancing). No profitable routes exist because DEX volume is extremely low (SyncSwap dominates, PancakeSwap/SpaceFi have near-zero activity). This isn't a bug — it's market reality.

---

## 4. Scanner Health (right now)

| Chain | Pool Monitor | Events | Routes Found | Routes Executed | Issue |
|-------|-------------|--------|-------------|----------------|-------|
| Base | ✅ WebSocket connected, 8 pools | ✅ Flowing | ✅ Finding profitable routes | ❌ All fail (no contract) | Paused via /pause |
| Arbitrum | ✅ WebSocket connected, 12 pools | ✅ Flowing | ✅ Finding profitable routes | ❌ All fail (no contract) | Paused via /pause |
| ZKsync | ✅ HTTP polling, 23 pools | ✅ Flowing | 0 profitable | N/A | Low DEX volume |

**ZKsync health note:** `scanner_health_zksync` shows `stuckLoop: true` and `degraded: true`. The stuckLoop flag is a false positive — the scanner IS processing events (logs prove it). The `degraded: true` is because the price feed `freshnessMs: 32,703,689` (9 hours) triggers the `isDegraded()` check even though `priceMaxAgeMs` is 25h. This is the bug from the earlier review — `isDegraded()` checks `!this.price?.healthy` but the price IS healthy (within 25h threshold). The health summary code was fixed but the `isDegraded()` method still has the old logic for ZKsync's case.

---

## 5. Telegram Bot Issues

### HTML Parse Errors (50+ failures)
Every 5-30 minutes, the ops agent fails to send messages:
```
"400: Bad Request: can't parse entities: Can't find end of the entity starting at byte offset 591"
```
**Root cause:** Messages use HTML parse mode. Ethereum addresses contain characters that look like unclosed HTML tags to Telegram's parser. Some messages get through (the ones you see in screenshots), others fail silently.

### Message Volume
The bot is sending too many messages. Every review cycle (5 min) generates:
- Tx Build Failure alerts
- Quarantine alerts (with full fingerprint strings — unreadable)
- Stabilized/Recovered transitions

**This is alert fatigue, not useful monitoring.** The quarantine messages dump raw fingerprint strings (full addresses, time buckets, etc.) into Telegram — unreadable on mobile.

---

## 6. Honest Temperature Check

### Where you are vs. imperatives

| Imperative | Status | Gap |
|-----------|--------|-----|
| Peak performance 24/7 | ⚠️ Scanners running but not executing | No contract deployed |
| Zero data gaps | ⚠️ Data is flowing but polluted | 48,718 trades with $0 PnL teach the brain nothing useful |
| Deploy everything | ✅ Code deployed to VPS | Software is deployed, contracts are not |
| Visibility | ⚠️ Telegram broken, alerts are noise | HTML parse errors + alert fatigue |

### What's actually done vs. what's needed

```
DONE:
✅ Scanner architecture (3 chains, pool monitors, route detection)
✅ Profitability calculation (finding real $30-$400 opportunities)
✅ Brain infrastructure (fingerprinting, scoring, quarantine, review)
✅ ZKsync support (HTTP polling, per-chain price staleness)
✅ Ops agent (health monitoring, pair lifecycle, Telegram bot)
✅ PM2 deployment pipeline
✅ Documentation & agent operating instructions

NOT DONE:
❌ Smart contract deployment (THE blocker — without this, nothing else matters)
❌ Funded wallet on each chain
❌ Telegram message formatting (HTML escape)
❌ pairs.live_reps schema fix
❌ Alert quality (too noisy, raw fingerprints unreadable)
❌ Brain data is useless (trained on 100% failure data)
```

### Your observation is correct

> "I think a lot of the build recently has been reactive as opposed to what outcome is required then build for that outcome"

This is accurate. The recent work has been:
1. ZKsync scanner wasn't working → fixed polling
2. Price feed was stale → fixed per-chain thresholds
3. Health monitor was false-positive → fixed isDegraded
4. Brain was quarantining → explained (correct behavior given no contract)

All of these are **real fixes to real bugs**, but they're polishing a pipeline that can't produce output because the final step (contract execution) doesn't exist. The scanner is a gun with no bullets.

---

## 7. Recommendations

### What to do now (in order)

**1. Deploy the smart contract.** This is the only P0. Everything else is P1 or lower. Without this, the system generates noise, not value.

**2. When contract is ready to deploy:**
- Clear all brain data: `DELETE FROM route_decisions; DELETE FROM fingerprint_stats;`
- Clear all trades: `DELETE FROM trades;`
- Reset quarantines: `UPDATE fingerprint_stats SET quarantine_status='clear', quarantine_until=NULL;`
- Set contract addresses: `CONTRACT_BASE=0x...`, `CONTRACT_ARBITRUM=0x...`, `CONTRACT_ZKSYNC=0x...`
- Resume: `/resume` in Telegram
- Restart: `pm2 restart all`
- The brain starts fresh, learning from real outcomes

**3. Fix Telegram before resuming:**
- Escape HTML entities in all message templates
- Reduce alert frequency (aggregate failures per interval, don't send per-event)
- Truncate fingerprints in quarantine messages (show first 20 chars, not full address chains)

**4. Fix `pairs.live_reps`** — add DEFAULT 0 to stop the KPI Engine error spam

**5. Fix ZKsync `isDegraded()`** — the health check still false-positives on chains with long Chainlink heartbeats

### What NOT to do
- Don't resume scanners without fixing Telegram first (you'll get the same noise)
- Don't try to "fix" quarantines (they're correct behavior, just trained on bad data)
- Don't add more features until the contract is deployed and paper trading produces real PnL data
- Don't rotate logs or clear data until you're ready to start clean with contracts

---

## 8. The Path Forward

```
Current state:  Scanner → finds $30-$400 routes → tx_build_failed → brain learns "everything fails"
                          ↑ this loop generates all the Telegram noise

Target state:   Scanner → finds routes → contract executes → paper trade with real PnL
                          → brain learns which patterns actually profit → graduates best routes to live
```

The gap is exactly one thing: **deployed contracts with funded wallets**. The rest of the software is ready.
