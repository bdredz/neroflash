# NeroFlash System Status

> Current production state. Read this before any operational task.
> Last updated: 2026-03-21 18:15 UTC

---

## Production Health

| Component | Status | Details |
|-----------|--------|---------|
| Base scanner | **Scanning** | 8 pools, WebSocket, paper mode, events flowing |
| Arbitrum scanner | **Scanning** | 12 pools, WebSocket, paper mode, events flowing |
| ZKsync scanner | **Scanning** | 23 pools, HTTP polling, paper mode, events flowing |
| Ops agent | **Running** | Telegram bot active, factory monitors, heartbeat, trade alerts |
| Telegram control panel | **Overhauled** | 6 new commands, clean format, incident tracking |
| Dead man's switch | **Active** | 30s heartbeat, 5min threshold, auto-pause on failure |
| Incidents table | **Active** | Structured issue tracking, auto-resolve on recovery |
| Log rotation | **Active** | pm2-logrotate: 10MB max, 5 rotations, compressed |
| DB backup | **Active** | Daily cron, 7-day retention |
| Smart contracts | **NOT DEPLOYED** | No chain has a deployed FlashArbExecutor |

## Telegram Commands

| Command | Description |
|---------|-------------|
| `/status` | One-line system state with chain summary |
| `/health` | Per-chain health with price/RPC/DB status |
| `/trades [hours]` | Recent trades with W/L/R stats |
| `/stats [hours]` | Win rate, avg profit, top pair |
| `/pnl` | Today's P&L breakdown + cumulative |
| `/risk` | Risk params, daily loss cap, kill switch |
| `/kill` | Emergency stop — pauses all trading |
| `/unkill` | Disengage kill switch (still paused until /resume) |
| `/diag` | Full diagnostic: PM2, heartbeats, incidents |
| `/watchdog [N\|off]` | View/set/disable watchdog interval |
| `/audit` | 13-check data quality audit |
| `/pairs` | Active pair lifecycle status |

## Active Issues (by priority)

### P0 — Blocker

| Issue | Impact | Fix |
|-------|--------|-----|
| No contract deployed | ALL routes rejected (`tx_build_failed`) | Deploy FlashArbExecutor to Base/Arb/ZKsync. See [CONTRACTS.md](../CONTRACTS.md) |

### P1 — Degraded

| Issue | Impact | Fix |
|-------|--------|-----|
| `pairs.live_reps` NOT NULL | KPI Engine errors every 60s | Add `DEFAULT 0` to column or fix insert paths |

### P2 — Expected / Self-Healing

| Issue | Impact | Fix |
|-------|--------|-----|
| Brain quarantines | Routes blocked by fingerprint | Self-heals when contract deployed and routes succeed |
| ZKsync `feed_degraded` | Periodic log noise | Expected — Chainlink 24h heartbeat, threshold set to 25h |

## Infrastructure

| Resource | Value |
|----------|-------|
| VPS | AWS Lightsail, `3.218.152.64`, us-east-1 |
| SSH | `ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64` |
| Process manager | PM2 (4 processes + pm2-logrotate) |
| Database | SQLite at `/home/ubuntu/data/neroflash.db` |
| DB backups | `/home/ubuntu/backups/neroflash-YYYYMMDD.db` (7-day retention) |
| Logs | `/home/ubuntu/logs/{process}-out.log` (rotated at 10MB) |
| Deploy | `ssh ... "cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all"` |

## Recent Deployments

| Date | Commit | Description |
|------|--------|-------------|
| 2026-03-21 | `73532ab` | feat: Telegram control panel overhaul — incidents, dead man's switch, 6 new commands, clean format |
| 2026-03-20 | `4722905` | fix: isDegraded false positive + catch handleLogs errors |
| 2026-03-19 | `c4ccb69` | fix: polling loop stability + health false positives |
| 2026-03-19 | `dc14f7a` | feat: ZKsync production-ready scanner + Probability Brain integration |

## What's Actually Working

- All 3 scanners online, receiving pool events, evaluating routes
- Telegram control panel with professional formatting and 12+ commands
- Dead man's switch: ops agent heartbeat every 30s, scanner refuses live if stale 5+ min
- Incidents table: structured issue tracking with auto-resolution on condition clear
- Live trade push alerts: win/loss/revert notifications on every live trade
- Hourly summary push (when live trades occur)
- Kill switch with /kill and /unkill flow
- Route detection finding real arbitrage opportunities ($30-$400+ gross profit)
- Brain evaluating, scoring, fingerprinting, and learning from outcomes
- pm2-logrotate managing log files (10MB, 5 rotations, compressed)
- Daily DB backup cron with 7-day retention
- PM2 auto-restart on crashes

## Next Steps

1. **Deploy smart contracts** → unblocks everything (P0)
2. **Fix `pairs.live_reps`** → stops KPI Engine error spam (P1)
3. **Set up watchdog cron** → automated health monitoring via Claude Code
4. **Brain quarantines** → will self-clear after #1
