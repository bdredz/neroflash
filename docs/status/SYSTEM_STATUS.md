# NeroFlash System Status

> Current production state. Read this before any operational task.
> Last updated: 2026-03-24

---

## Production Health

| Component | Status | Details |
|-----------|--------|---------|
| Base scanner | **Scanning (paper)** | 8 pools, WebSocket, contract deployed, paper trades flowing |
| Arbitrum scanner | **Scanning** | 12 pools, WebSocket, paper mode, events flowing |
| ZKsync scanner | **Intentionally stopped** | Requires low-activity nuance not priority now. DO NOT restart. Flag: `system_state.zksync_scanner_status` |
| Ops agent | **Running** | Telegram bot active, factory monitors, heartbeat, trade alerts |
| Telegram control panel | **Overhauled** | 14+ commands, /golive & /gopaper added, incident tracking |
| Dead man's switch | **Active** | 30s heartbeat, 5min threshold, auto-pause on failure |
| Incidents table | **Active** | Structured issue tracking, auto-resolve on recovery, escalation on repeated re-opens |
| Telegram logging | **Active** | `telegram_log` table — all outbound messages logged with category/severity/chain |
| Trade data hardening | **Active** | Zero-trust: `paper_reverted` status, trade validation guards, sim revert alerts |
| Log rotation | **Active** | pm2-logrotate: 10MB max, 5 rotations, compressed |
| DB backup | **Active** | Daily cron, 7-day retention |
| Smart contracts | **Base + Arbitrum DEPLOYED** | Both at `0xD1F1D2882a7022429845019f04441E9E628D989B` |

## Telegram Commands

| Command | Description |
|---------|-------------|
| `/status` | One-line system state with chain summary |
| `/health` | Per-chain health with price/RPC/DB status |
| `/trades [hours]` | Recent trades with W/L/R stats |
| `/stats [hours]` | Win rate, avg profit, top pair |
| `/pnl` | Today's P&L breakdown + cumulative |
| `/risk` | Risk params, daily loss cap, kill switch |
| `/kill` | Emergency stop — all chains, manual resume only |
| `/unkill` | Disengage kill switch (then /resume to restart) |
| `/diag` | Full diagnostic: PM2, heartbeats, incidents |
| `/watchdog [N\|off]` | View/set/disable watchdog interval |
| `/audit` | 13-check data quality audit |
| `/pairs` | Active pair lifecycle status |
| `/golive <chain>` | Switch scanner to live trading (requires ≥50 paper trades, ≥8% win rate) |
| `/gopaper <chain>` | Revert scanner to paper mode |

## Active Issues (by priority)

### P0 — Blocker

_No P0 issues. Base contract deployed 2026-03-22._

### P1 — Degraded

_No P1 issues._

### P2 — Expected / Self-Healing

| Issue | Impact | Fix |
|-------|--------|-----|
| Brain quarantines | Routes blocked by fingerprint | Self-heals when contract deployed and routes succeed |

## Infrastructure

| Resource | Value |
|----------|-------|
| VPS | AWS Lightsail, `3.218.152.64`, us-east-1 |
| SSH | `ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64` |
| Process manager | PM2 (3 processes + pm2-logrotate) |
| Database | SQLite at `/home/ubuntu/data/neroflash.db` |
| DB backups | `/home/ubuntu/backups/neroflash-YYYYMMDD.db` (7-day retention) |
| Logs | `/home/ubuntu/logs/{process}-out.log` (rotated at 10MB) |
| Deploy | `ssh ... "cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all"` then `bash scripts/verify-deploy.sh` |
| Deploy verification | `scripts/verify-deploy.sh` — 3-layer check (pipeline/performance/safety), MUST pass after every deploy |

## Recent Deployments

| Date | Commit | Description |
|------|--------|-------------|
| 2026-03-23 | `9098899` | feat: Zero-trust trade data hardening — paper_reverted status, trade validation, sim revert alerts, query integrity |
| 2026-03-22 | `f825430` | feat: Telegram message logging, incident escalation, phase-aware alert suppression, API key fix |
| 2026-03-22 | — | feat: Arbitrum contract deployed, pre-deployment trades archived (48,718 → paper_archived) |
| 2026-03-22 | `e09ac8b` | feat: Elite pause/kill system, deploy verification script, post-mortem |
| 2026-03-22 | `bb0f0e7` | feat: Base contract deployed, /golive & /gopaper commands, enabled flag for chains |
| 2026-03-21 | `73532ab` | feat: Telegram control panel overhaul — incidents, dead man's switch, 6 new commands, clean format |
| 2026-03-20 | `4722905` | fix: isDegraded false positive + catch handleLogs errors |
| 2026-03-19 | `c4ccb69` | fix: polling loop stability + health false positives |
| 2026-03-19 | `dc14f7a` | feat: ZKsync production-ready scanner + Probability Brain integration |

## What's Actually Working

- Base + Arbitrum scanners online, receiving pool events, evaluating routes (6,768+ paper trades)
- Zero-trust PnL field contract enforced: actualPnl=0 for paper, simulatedExecutablePnl for paper signal, realizedPnl for live net
- Size ladder per-band info logging is present in the local worktree; fresh in-repo band-event evidence is not yet captured
- Camelot Algebra quoter address corrected in local config; active observed families verified as UniV3 Base/Arbitrum
- Base revert decoding fixed — UnknownSelector misparse eliminated
- 18 zero-trust source tests pass locally (12 PnL + 6 revert decoder)
- Telegram control panel with professional formatting and 12+ commands
- Dead man's switch: ops agent heartbeat every 30s, scanner refuses live if stale 5+ min
- Incidents table: structured issue tracking with auto-resolution on condition clear
- Kill switch with /kill and /unkill flow
- Brain evaluating, scoring, fingerprinting, and learning from outcomes
- pm2-logrotate managing log files (10MB, 5 rotations, compressed)
- Daily DB backup cron with 7-day retention
- PM2 auto-restart on crashes

## Zero-Trust E2E Execution (Active)

Plan: `zero-trust-e2e-trade-execution-plan.md` (repo root)

| Node | Status | Summary |
|------|--------|---------|
| A1 | **COMPLETE** | Paper actualPnl decontamination — 14 consumers fixed across 3 revisions, 12 regression tests, zero silent fallbacks |
| A2 | **CURRENT** | Per-band info logging expanded in local code; fresh band-event runtime cohort still missing |
| A3 | **COMPLETE** | Active observed Base + Arbitrum families verified against current config and runtime ABI mapping |
| A4 | **COMPLETE** | Base revert decoding fixed — strips Raw Call Arguments block before selector extraction |
| A5 | **PENDING** | Stage 1 funnel truth report |

## Next Steps

1. **A2 evidence** — capture a fresh runtime cohort containing `size_ladder_band` / `size_ladder_result`
2. **A5** — build Stage 1 funnel truth report from fresh band-event evidence
3. **Go live** — only after Stage 1 criteria are actually met
