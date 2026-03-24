# Scanner Operations Runbook
Status: active
Owner: operator
Last Updated: 2026-03-23
Scope: Exact stop/build/start/log commands for scanner processes
Stage: cross-stage
Source of Truth: repo package.json

## Commands (from package.json)

### Build
```
npm run build
```

### Paper Mode
```
npm run paper:base       # Base chain paper
npm run paper:arb        # Arbitrum chain paper
npm run start:paper      # PM2 paper stack (all chains)
```

### Live Mode
```
npm run start:base       # Base chain live
npm run start:arb        # Arbitrum chain live
```

### Control
```
npm run stop             # Stop all PM2 processes
npm run logs             # Tail PM2 logs
```

## Startup Validation Procedure
1. Stop current processes: `npm run stop`
2. Build: `npm run build` — must pass with zero errors
3. Verify env/config: check `.env` for correct chain settings
4. Start paper scanners: `npm run start:paper`
5. Tail logs: `npm run logs`
6. Verify in logs:
   - Native quote path available
   - Approved route families only
   - No immediate unknown error cluster
   - Quote provenance shows `native`
7. Record startup in KB evidence file

## Rollback to Paper-Only
1. `npm run stop`
2. Verify no live processes remain: `pm2 status`
3. `npm run start:paper`
4. Confirm paper-only mode in logs

## VPS Operations
```
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64
cd /home/ubuntu
git pull origin main
npm run build
pm2 restart all
pm2 status         # Verify all online
pm2 logs           # Verify activity flowing
```

## Open Risks
- Wrong mode (paper vs live) can be started accidentally
- Env misconfiguration can connect to wrong chain

## Next Action
Use this runbook for all scanner operations
