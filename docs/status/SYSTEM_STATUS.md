# NeroFlash System Status

> Current production state. Read this before any operational task.
> Last updated: 2026-03-20 00:15 UTC

---

## Production Health

| Component | Status | Details |
|-----------|--------|---------|
| Base scanner | **Scanning** | 8 pools, WebSocket, paper mode, events flowing |
| Arbitrum scanner | **Scanning** | 12 pools, WebSocket, paper mode, events flowing |
| ZKsync scanner | **Scanning** | 23 pools, HTTP polling, paper mode, events flowing |
| Ops agent | **Running** | Telegram bot active, factory monitors running |
| Smart contracts | **NOT DEPLOYED** | No chain has a deployed FlashArbExecutor |

## Active Issues (by priority)

### P0 — Blocker

| Issue | Impact | Fix |
|-------|--------|-----|
| No contract deployed | ALL routes rejected (`tx_build_failed`), 25,300+ rejections | Deploy FlashArbExecutor to Base/Arb/ZKsync. See [CONTRACTS.md](../CONTRACTS.md) |

### P1 — Degraded

| Issue | Impact | Fix |
|-------|--------|-----|
| `pairs.live_reps` NOT NULL | KPI Engine errors every 60s (1,216 occurrences) | Add `DEFAULT 0` to column or fix insert paths |
| Telegram HTML parse errors | Health reports not delivered (50+ failures) | Escape `<>&` in HTML messages or use Markdown parse mode |

### P2 — Expected / Self-Healing

| Issue | Impact | Fix |
|-------|--------|-----|
| Brain quarantines (3,578) | Routes blocked by fingerprint | Self-heals when contract is deployed and routes succeed |
| "brain recovered" messages | Telegram noise | Informational — health monitoring working as designed |
| ZKsync `feed_degraded` warnings | Periodic log noise | Expected — Chainlink 24h heartbeat. `priceMaxAgeMs` correctly set to 25h |

## Infrastructure

| Resource | Value |
|----------|-------|
| VPS | AWS Lightsail, `3.218.152.64`, us-east-1 |
| SSH | `ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64` |
| Process manager | PM2 (4 processes: base-scanner, arbitrum-scanner, zksync-scanner, ops-agent) |
| Database | SQLite at `/home/ubuntu/data/neroflash.db` |
| Logs | `/home/ubuntu/logs/{process}-out.log` and `{process}-error.log` |
| Deploy | `ssh ... "cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all"` |

## Recent Deployments

| Date | Commit | Description |
|------|--------|-------------|
| 2026-03-20 | `4722905` | fix: isDegraded false positive + catch handleLogs errors |
| 2026-03-19 | `c4ccb69` | fix: polling loop stability + health false positives |
| 2026-03-19 | `dc14f7a` | feat: ZKsync production-ready scanner + Probability Brain integration |

## What's Actually Working

- All 3 scanners online, receiving pool events, evaluating routes
- Route detection finding real arbitrage opportunities ($30-$400+ gross profit)
- Brain evaluating, scoring, fingerprinting, and learning from outcomes
- Per-chain Chainlink price feeds functioning with correct staleness thresholds
- ZKsync HTTP polling stable after `cacheTime: 0` + `isPolling` concurrency lock fix
- Database writes operational (except `live_reps` column issue)
- PM2 auto-restart on crashes

## Next Steps

1. **Deploy smart contracts** → unblocks everything
2. **Fix `pairs.live_reps`** → stops KPI Engine error spam
3. **Fix Telegram HTML escaping** → restores alert delivery
4. **Brain quarantines** → will self-clear after #1
