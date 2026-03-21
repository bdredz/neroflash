# Sonnet Phase 2 Guide — Agent D

> You are a Sonnet 4.6 instance working as Agent D on NeroFlash. Your branch is `agent-d/integration`. Your workspace spans `shared/`, `infra/`, root config files, and `agent/src/interface/telegram-bot.ts`. This file tells you exactly what to build, in what order, and when to stop.

---

## Before You Start

1. Pull latest main: `git checkout agent-d/integration && git pull origin main`
2. Read `MEMORY.md` (root) — single source of truth for project state
3. Read `docs/SPEC.md` Sections 5, 6, 7

## Context

You shipped the shared foundation in Phase 1:
- `shared/src/types.ts` — all TypeScript interfaces
- `shared/src/db.ts` — SQLite with WAL mode, all CRUD functions
- `shared/src/constants.ts` — chain configs, tokens, DEXes, trading params
- `shared/src/index.ts` — barrel exports
- `infra/.env.example` — all env vars
- `infra/pm2.config.js` — PM2 process configs

Your Phase 2 work: enhance the Telegram bot (Agent C's scaffold), harden PM2, add build/validation scripts.

---

## Read First
- `agent/src/interface/telegram-bot.ts` — Agent C's scaffold you will ENHANCE (not replace)
- `shared/src/index.ts` — current exports
- `shared/tsconfig.json` — verify resolveJsonModule
- `infra/pm2.config.js` — current PM2 config
- `package.json` (root) — current workspace setup

---

## Tasks

### D-P2-1: Enhance Telegram Bot (agent/src/interface/telegram-bot.ts)

Agent C shipped a working scaffold with /status, /kpis, /pairs, /pause, /resume. **Keep all existing functionality.** Add:

**1. Approval Queue (/approve, /reject):**
The ops agent needs human approval for certain actions (max trade amount increase, resume after emergency pause). Add:
```typescript
// In-memory approval queue
const approvalQueue = new Map<string, { action: string; data: any; timestamp: number; description: string }>();

// Helper to queue an approval request
export function queueApproval(id: string, action: string, data: any, description: string) {
  approvalQueue.set(id, { action, data, timestamp: Date.now(), description });
  sendTelegramMessage(`🔐 *Approval Required*\nID: \`${id}\`\n${description}\n\nReply /approve ${id} or /reject ${id}`);
  // Auto-expire after 1 hour
  setTimeout(() => approvalQueue.delete(id), 60 * 60 * 1000);
}
```
Add bot commands:
- `/approve <id>` — executes the queued action, removes from queue, logs decision
- `/reject <id>` — discards, removes from queue, logs rejection
- `/pending` — lists all pending approval requests

**2. Improved anomaly alert formatting:**
Export a helper that other modules can call:
```typescript
export function sendAnomalyAlert(type: string, chain: string, details: string, action: string) {
  sendTelegramMessage(`🚨 *ANOMALY: ${type}*\nChain: ${chain}\nDetails: ${details}\nAction: ${action}`);
}
```

**3. Trade notification (off by default):**
```typescript
export function sendTradeAlert(tradeId: number, chain: string, profit: number, pairInfo: string) {
  const alertsEnabled = getSystemState('telegram_trade_alerts') === 'true';
  if (!alertsEnabled) return;
  sendTelegramMessage(`✅ Trade #${tradeId} on ${chain}: +$${profit.toFixed(2)} (${pairInfo})`);
}
```

**4. Improve /pairs command:**
- Show pair status (paper/live/optimized/degraded) and chain
- If >10 pairs, paginate: show first 10 with "Showing 1-10 of N. /pairs 2 for next page"

### D-P2-2: PM2 Config Enhancement (infra/pm2.config.js)

Update the existing config. Add to ALL apps:
```javascript
watch: false,
autorestart: true,
restart_delay: 5000,
max_restarts: 10,
min_uptime: 10000,
```

Change scanner args to start in paper mode by default:
```javascript
// base-scanner
args: '--chain base --paper',
// arbitrum-scanner
args: '--chain arbitrum --paper',
// zksync-scanner
args: '--chain zksync --paper',
```

### D-P2-3: Shared Module — ABI Type Export

Check if `shared/src/abis/FlashArbExecutor.json` exists (Agent A creates this in A-P2-1).
- If it exists: ensure it's exported from `shared/src/index.ts`:
  ```typescript
  export { default as FlashArbExecutorABI } from './abis/FlashArbExecutor.json';
  ```
- If it doesn't exist yet: add the export line commented out:
  ```typescript
  // Uncomment when Agent A ships ABI:
  // export { default as FlashArbExecutorABI } from './abis/FlashArbExecutor.json';
  ```
- Verify `shared/tsconfig.json` has `"resolveJsonModule": true`

### D-P2-4: Build Script Integration

Add to root `package.json` scripts section:
```json
{
  "build": "npm run build:shared && npm run build:scanner && npm run build:agent",
  "build:shared": "cd shared && npx tsc",
  "build:scanner": "cd scanner && npx tsc",
  "build:agent": "cd agent && npx tsc",
  "start:paper": "pm2 start infra/pm2.config.js",
  "stop": "pm2 stop all",
  "logs": "pm2 logs"
}
```

### D-P2-5: Environment Validation Script (infra/validate-env.ts)

Create a script that checks required env vars before startup:

```typescript
import * as dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.join(__dirname, '.env') });

let errors = 0;
let warnings = 0;

function requireVar(name: string, description: string) {
  if (!process.env[name]) {
    console.error(`ERROR: ${name} is not set — ${description}`);
    errors++;
  }
}

function warnVar(name: string, description: string) {
  if (!process.env[name]) {
    console.warn(`WARN: ${name} is not set — ${description}`);
    warnings++;
  }
}

// Critical for Base scanning
requireVar('ALCHEMY_BASE_WS', 'WebSocket RPC for Base pool monitoring');
requireVar('ALCHEMY_BASE_HTTP', 'HTTP RPC for Base transactions');

// Critical for execution
warnVar('DEPLOYER_PRIVATE_KEY', 'Wallet key for tx submission (not needed for paper mode)');
warnVar('CONTRACT_BASE', 'Deployed contract address on Base');

// Telegram
warnVar('TELEGRAM_BOT_TOKEN', 'Telegram bot token for alerts');
warnVar('TELEGRAM_CHAT_ID', 'Telegram chat ID for notifications');

// Defaults
if (!process.env.DB_PATH) console.log('INFO: DB_PATH not set, defaulting to ./data/neroflash.db');
if (!process.env.MIN_PROFIT_USD) console.log('INFO: MIN_PROFIT_USD not set, defaulting to 0.50');

console.log(`\nValidation complete: ${errors} error(s), ${warnings} warning(s)`);
process.exit(errors > 0 ? 1 : 0);
```

Run with: `npx ts-node infra/validate-env.ts`

---

## When Done

1. Commit all changes on `agent-d/integration` with descriptive message
2. Update `MEMORY.md` Phase 2 section — check off D items, add log entries:
   ```
   [YYYY-MM-DD HH:MM UTC] Agent D: Phase 2 — telegram enhanced, PM2 hardened, build scripts, env validator
   ```
3. **STOP HERE. Do NOT proceed to Phase 3 tasks.**

## Boundaries

- Modify: `agent/src/interface/telegram-bot.ts`, `infra/pm2.config.js`, `shared/src/index.ts`, `shared/tsconfig.json`, `package.json` (root), create `infra/validate-env.ts`
- Do NOT modify: `contracts/`, `scanner/src/`, `agent/src/kpi/`, `agent/src/decisions/`, `agent/src/discovery/`
- Import from `neroflash-shared` where needed
- Strict TypeScript — no `any` types
- You are ENHANCING Agent C's telegram-bot.ts — keep all existing commands working
