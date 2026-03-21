# Telegram Control Panel + Watchdog Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Transform the Telegram bot from a debug log dump into a professional operator control panel with live trade alerts, dead man's switch, incident tracking, and watchdog diagnostics — required before going live on Base.

**Architecture:** Modify existing files only (no new files). Add incidents table to DB schema. Overhaul all 18 sendTelegramMessage call sites with consistent format language. Add dead man's switch as ops-agent heartbeat check in scanner route processor. Add /kill, /pnl, /risk, /diag, /watchdog commands. Add hourly summary interval. Wire trade push alerts.

**Tech Stack:** TypeScript, better-sqlite3, Telegraf, pino, PM2

---

## Task 1: Add Incidents Table to DB Schema

**Files:**
- Modify: `shared/src/db.ts:75-240` (createSchema)
- Modify: `shared/src/types.ts` (add Incident type)

**Step 1: Add Incident type to types.ts**

Add after the existing `SystemState` type:

```typescript
export interface Incident {
  id: number;
  timestamp: number;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  category: string;
  chain: string | null;
  summary: string;
  detailsJson: string;
  autoAction: string | null;
  status: 'open' | 'auto_resolved' | 'manually_resolved';
  resolvedAt: number | null;
  resolutionNote: string | null;
}
```

**Step 2: Add incidents table to createSchema in db.ts**

Add after the `brain_actions` CREATE TABLE block (before the closing backtick of `db.exec`):

```sql
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp INTEGER NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('CRITICAL','WARNING','INFO')),
  category TEXT NOT NULL,
  chain TEXT,
  summary TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  auto_action TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','auto_resolved','manually_resolved')),
  resolved_at INTEGER,
  resolution_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
CREATE INDEX IF NOT EXISTS idx_incidents_severity ON incidents(severity, status);
CREATE INDEX IF NOT EXISTS idx_incidents_ts ON incidents(timestamp);
```

**Step 3: Add DB helper functions in db.ts**

Add after existing `getRecentBrainActions` function:

```typescript
export function insertIncident(incident: Omit<Incident, 'id' | 'resolvedAt' | 'resolutionNote'>): number {
  const stmt = getDb().prepare(`
    INSERT INTO incidents (timestamp, severity, category, chain, summary, details_json, auto_action, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    incident.timestamp, incident.severity, incident.category, incident.chain,
    incident.summary, incident.detailsJson, incident.autoAction, incident.status
  );
  return result.lastInsertRowid as number;
}

export function resolveIncident(id: number, status: 'auto_resolved' | 'manually_resolved', note?: string): void {
  getDb().prepare(`
    UPDATE incidents SET status = ?, resolved_at = ?, resolution_note = ?
    WHERE id = ? AND status = 'open'
  `).run(status, Math.floor(Date.now() / 1000), note ?? null, id);
}

export function resolveIncidentsByCategory(category: string, chain: string | null, note?: string): void {
  const now = Math.floor(Date.now() / 1000);
  if (chain) {
    getDb().prepare(`
      UPDATE incidents SET status = 'auto_resolved', resolved_at = ?, resolution_note = ?
      WHERE category = ? AND chain = ? AND status = 'open'
    `).run(now, note ?? 'condition cleared', category, chain);
  } else {
    getDb().prepare(`
      UPDATE incidents SET status = 'auto_resolved', resolved_at = ?, resolution_note = ?
      WHERE category = ? AND status = 'open'
    `).run(now, note ?? 'condition cleared', category);
  }
}

export function getOpenIncidents(): Incident[] {
  return mapRows<Incident>(
    getDb().prepare(`SELECT * FROM incidents WHERE status = 'open' ORDER BY severity, timestamp DESC`).all() as Record<string, unknown>[]
  );
}

export function getRecentIncidents(limit: number = 20): Incident[] {
  return mapRows<Incident>(
    getDb().prepare(`SELECT * FROM incidents ORDER BY timestamp DESC LIMIT ?`).all(limit) as Record<string, unknown>[]
  );
}
```

**Step 4: Export new functions from shared index**

Add to `shared/src/index.ts` exports:

```typescript
export { insertIncident, resolveIncident, resolveIncidentsByCategory, getOpenIncidents, getRecentIncidents } from './db';
export type { Incident } from './types';
```

**Step 5: Build and verify**

Run: `npm run build:shared`
Expected: Clean compile, no errors.

**Step 6: Commit**

```bash
git add shared/src/db.ts shared/src/types.ts shared/src/index.ts
git commit -m "feat: add incidents table for structured issue tracking"
```

---

## Task 2: Ops Agent Heartbeat + Dead Man's Switch

**Files:**
- Modify: `agent/src/index.ts` (add heartbeat interval)
- Modify: `scanner/src/runtime/route-processor.ts` (check heartbeat before live)
- Modify: `shared/src/db.ts` (ensure setSystemState is exported — already is)

**Step 1: Add ops agent heartbeat writer in agent/src/index.ts**

Add after the health monitor interval (line ~71), before `logger.info('All agent loops started.')`:

```typescript
// Ops Agent heartbeat: 30s interval — scanners check this for dead man's switch
setInterval(() => {
  try {
    setSystemState('ops_agent_heartbeat', String(Math.floor(Date.now() / 1000)));
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : err }, 'Error writing ops agent heartbeat');
  }
}, 30 * 1000);

// Write initial heartbeat immediately
setSystemState('ops_agent_heartbeat', String(Math.floor(Date.now() / 1000)));
```

**Step 2: Add dead man's check in scanner route processor**

In `scanner/src/runtime/route-processor.ts`, in the `processRouteCandidate` function, add a dead man's check before the `if (paper)` branch (around line 190):

```typescript
// Dead man's switch: refuse live trades if ops agent heartbeat is stale
if (!paper) {
  const heartbeatStr = getSystemState('ops_agent_heartbeat');
  const heartbeatAge = heartbeatStr
    ? Math.floor(Date.now() / 1000) - parseInt(heartbeatStr, 10)
    : Infinity;
  const DEAD_MAN_THRESHOLD = 300; // 5 minutes

  if (heartbeatAge > DEAD_MAN_THRESHOLD) {
    runtimeHealth.recordRejection('dead_man_blocked');
    logRouteRejection(logger, chain.name, route, priceQuote, ['dead_man_blocked'], detectedAtMs, undefined, {
      gasCostUsd: gasEstimate.gasCostUsd,
    });
    brain.recordOutcome(decisionId, 'dead_man_blocked', 0);
    return 'rejected';
  }
}
```

Also add `'dead_man_blocked'` to the `RouteRejectionReason` union type at the top of the file.

Also add `getSystemState` to the imports from `neroflash-shared` if not already present (check the import line at top of file).

**Step 3: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 4: Commit**

```bash
git add agent/src/index.ts scanner/src/runtime/route-processor.ts
git commit -m "feat: add dead man's switch — scanner refuses live if ops agent stale"
```

---

## Task 3: Overhaul All Alert Messages (alert-watcher.ts)

**Files:**
- Modify: `agent/src/monitoring/alert-watcher.ts`

**Step 1: Replace all message templates**

Rewrite the entire `runAlertWatcher` function body with clean, consistent formatting. Replace all 7 alert/recovery pairs. Key changes:
- Consistent `🔴 CRITICAL · CATEGORY · Chain` format
- `⚠️ WARNING · CATEGORY · Chain` for warnings
- `✅ RECOVERED · CATEGORY · Chain` for recoveries
- No raw fingerprint strings — use counts only
- Concise single-line details

Also wire incident logging: on every alert trigger, call `insertIncident()`. On recovery, call `resolveIncidentsByCategory()`.

Add imports at top:

```typescript
import { insertIncident, resolveIncidentsByCategory } from 'neroflash-shared';
```

Replace message templates:

**Price unhealthy:**
```
Alert: `⚠️ WARNING · Price Stale · ${chain}\n  ${health.price?.source ?? '?'} · ${health.price?.reason ?? 'unknown'}`
Recovery: `✅ RECOVERED · Price Feed · ${chain}`
```

**Stuck loop:**
```
Alert: `🔴 CRITICAL · Scanner Stuck · ${chain}\n  No pool updates 5+ min · ${health.websocket?.watchedPools ?? 0} pools`
Recovery: `✅ RECOVERED · Scanner Loop · ${chain}`
```

**RPC degraded:**
```
Alert: `⚠️ WARNING · RPC Fallback · ${chain}\n  Primary down · Latency ${health.rpc?.lastLatencyMs ?? '?'}ms`
Recovery: `✅ RECOVERED · RPC Primary · ${chain}`
```

**DB write failed:**
```
Alert: `🔴 CRITICAL · DB Write Failed · ${chain}\n  ${health.dbWrite?.lastError ?? 'unknown'}`
Recovery: `✅ RECOVERED · DB Writes · ${chain}`
```

**Tx build failures:**
```
Alert: `⚠️ WARNING · Tx Build Failures · ${chain}\n  ${delta} new failures · ${currentCount} total`
Recovery: `✅ RECOVERED · Tx Build · ${chain}`
```

**Brain degraded:**
```
Alert: `⚠️ WARNING · Brain Degraded · ${chain}\n  Regime: ${brainHealth?.regime ?? '?'} · ${brainHealth?.activeQuarantines ?? 0} quarantines`
Recovery: `✅ RECOVERED · Brain · ${chain}`
```

**Brain quarantine (no raw fingerprints!):**
```
Alert: `⚠️ WARNING · New Quarantines · ${chain}\n  ${brainReview?.newlyQuarantined.length ?? 0} fingerprints quarantined`
Recovery: (remove the "no new quarantines" recovery — it's noise)
```

For each alert trigger, also call:
```typescript
insertIncident({
  timestamp: Math.floor(Date.now() / 1000),
  severity: /* CRITICAL or WARNING based on condition */,
  category: condition, // e.g. 'price_unhealthy', 'stuck_loop'
  chain,
  summary: alertMsg.replace(/[*_`]/g, ''), // strip markdown
  detailsJson: JSON.stringify(health),
  autoAction: null,
  status: 'open',
});
```

For each recovery, also call:
```typescript
resolveIncidentsByCategory(condition, chain, 'auto-recovered');
```

**Step 2: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 3: Commit**

```bash
git add agent/src/monitoring/alert-watcher.ts
git commit -m "feat: overhaul alert messages — clean format + incident logging"
```

---

## Task 4: Overhaul Health Monitor Messages

**Files:**
- Modify: `agent/src/monitoring/health-monitor.ts`

**Step 1: Replace all message templates in health-monitor.ts**

Apply the same format language to all sendTelegramMessage calls:

**Scanner down (no heartbeat):**
```
🔴 CRITICAL · Scanner Down · ${chain}
  No heartbeat · Pools: 0
```

**Scanner down (stale):**
```
🔴 CRITICAL · Scanner Down · ${chain}
  Last seen ${timeAgo} ago · ${hb.poolsCount} pools
```

**Scanner recovered:**
```
✅ RECOVERED · Scanner · ${chain}
  ${hb.poolsCount} pools · Up ${uptimeStr}
```

**Dead man alert — upgrade with auto-pause:**
```typescript
// In checkPM2DeadMan, when allStale && !deadManAlerted:
setSystemState('system_paused', 'true');
insertIncident({
  timestamp: now(),
  severity: 'CRITICAL',
  category: 'dead_man',
  chain: null,
  summary: 'All scanners unresponsive 5+ min — live trading paused',
  detailsJson: '{}',
  autoAction: 'system_paused',
  status: 'open',
});
await sendTelegramMessage(
  `🔴 DEAD MAN · All Scanners\n  No heartbeat 5+ min\n  Live trading AUTO-PAUSED\n  /resume after investigation`
);
```

**Brain missing:**
```
⚠️ WARNING · Brain Missing · ${chain}
  No brain state in DB
```

**Brain degraded:**
```
⚠️ WARNING · Brain Degraded · ${chain}
  ${state.regime} · ${state.activeQuarantines} quarantines · ${state.routeDecisions24h} decisions/24h
```

**Brain recovered:**
```
✅ RECOVERED · Brain · ${chain}
  ${state.regime} · ${state.activeQuarantines} quarantines
```

**Brain quarantine (no raw fingerprints!):**
```
⚠️ WARNING · Quarantine Spike · ${chain}
  ${review.newlyQuarantined.length} new · ${review.activeQuarantines} total
```

**Brain recovery:**
```
✅ Quarantine Cleared · ${chain}
  ${review.recoveredFingerprints.length} recovered
```

**Graduation milestones — keep existing format, already clean.**

**Step 2: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 3: Commit**

```bash
git add agent/src/monitoring/health-monitor.ts
git commit -m "feat: overhaul health monitor messages — clean format + dead man auto-pause"
```

---

## Task 5: Overhaul Telegram Bot Commands + Add New Commands

**Files:**
- Modify: `agent/src/interface/telegram-bot.ts`

This is the largest task. Rewrite command handlers and add new ones.

**Step 1: Fix sendTelegramMessage — escape Markdown special chars**

Replace the existing `sendTelegramMessage` function:

```typescript
function escapeMarkdown(text: string): string {
  // Escape characters that break Telegram Markdown parsing
  // But preserve our intentional formatting (* for bold, _ for italic)
  // Only escape unintended special chars in data values
  return text.replace(/([[\]()~`>#+=|{}.!\\-])/g, '\\$1');
}

export function sendTelegramMessage(text: string) {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chatId) return;
  // Use MarkdownV2 for better escaping, fallback to plain text on failure
  bot.telegram.sendMessage(chatId, text, { parse_mode: 'Markdown' })
    .catch(() => {
      // Retry without parse mode if Markdown fails
      bot.telegram.sendMessage(chatId, text.replace(/[*_`]/g, ''))
        .catch((err: unknown) => log.error({ err: err instanceof Error ? err.message : err }, 'Failed to send Telegram message'));
    });
}
```

**Step 2: Rewrite /status command**

```typescript
bot.command('status', (ctx) => {
  const isPaused = getSystemState('system_paused') === 'true';
  const isKilled = getSystemState('kill_switch') === 'true';
  const heartbeats = getHeartbeats();
  const chains = heartbeats.map(h => `${h.chain} ${h.poolsCount}p`).join(' · ');
  const state = isKilled ? '🛑 KILLED' : isPaused ? '🔴 PAUSED' : '🟢 LIVE';
  ctx.reply(`${state} · ${chains || 'no scanners'}\n${new Date().toISOString().slice(0, 19)}Z`);
});
```

**Step 3: Rewrite /trades command with clean format**

Keep the existing query logic but reformat output to match the approved design:

```typescript
// Summary line:
`📊 TRADES · Last ${windowHours}h\n━━━━━━━━━━━━━━━━━━━\n  ${wins}W · ${losses}L · ${reverts}R · ${winPct}% WR\n  Net $${netPnl.toFixed(2)} · Gas $${totalGas.toFixed(2)}\n━━━━━━━━━━━━━━━━━━━`

// Each recent trade:
const icon = t.actual_pnl > 0 ? '🟢' : t.status === 'reverted' ? '🔻' : '🔻';
`${icon} ${pnlStr} · ${pairName} · ${t.chain}\n  ${t.route_type} · Gas $${t.gas_cost.toFixed(2)} · ${time}`
```

**Step 4: Rewrite /stats command**

Same query, cleaner format:

```typescript
`📊 STATS · Last ${windowHours}h\n━━━━━━━━━━━━━━━━━━━\n  WR ${winPct}% (${wins}/${attempts})\n  Avg win +$${avgProfit} · Avg gas $${avgGas}\n  Best +$${best} · Worst $${worst}\n  Top pair: ${topPairName}`
```

**Step 5: Rewrite /health command**

Tighter per-chain format:

```typescript
// Per chain:
`${icon} ${chain} · ${ageStr} · ${hb.poolsCount} pools · up ${uptime}\n  Price ${pIcon} · RPC ${rpcIcon} ${lat} · DB ${dbIcon}\n  Routes: ${detected} eval · ${accepted} acc · ${rejected} rej`
```

**Step 6: Add /pnl command**

```typescript
bot.command('pnl', (ctx) => {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const todayStart = now - (now % 86400); // midnight UTC

  const today = db.prepare(`
    SELECT
      SUM(CASE WHEN actual_pnl > 0 THEN actual_pnl ELSE 0 END) as grossProfit,
      SUM(gas_cost) as totalGas,
      SUM(flash_fee) as totalFees,
      SUM(actual_pnl) - SUM(gas_cost) - SUM(flash_fee) as netPnl,
      COUNT(*) as trades,
      SUM(CASE WHEN actual_pnl > 0 THEN 1 ELSE 0 END) as wins
    FROM trades WHERE timestamp >= ? AND status != 'paper'
  `).get(todayStart) as any;

  const cumulative = db.prepare(`
    SELECT SUM(actual_pnl) - SUM(gas_cost) - SUM(flash_fee) as netPnl
    FROM trades WHERE status != 'paper'
  `).get() as any;

  const net = today?.netPnl ?? 0;
  const cum = cumulative?.netPnl ?? 0;
  const trades = today?.trades ?? 0;
  const wins = today?.wins ?? 0;

  ctx.reply(
    `💰 P&L · Today\n━━━━━━━━━━━━━━━━━━━\n` +
    `  Net      $${net.toFixed(2)}\n` +
    `  Gross    $${(today?.grossProfit ?? 0).toFixed(2)}\n` +
    `  Gas      -$${(today?.totalGas ?? 0).toFixed(2)}\n` +
    `  Fees     -$${(today?.totalFees ?? 0).toFixed(2)}\n` +
    `  Trades   ${trades} (${wins}W)\n` +
    `━━━━━━━━━━━━━━━━━━━\n` +
    `  Cumul    $${cum.toFixed(2)}`
  );
});
```

**Step 7: Add /risk command**

```typescript
bot.command('risk', (ctx) => {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const todayStart = now - (now % 86400);

  const todayLoss = db.prepare(`
    SELECT COALESCE(SUM(ABS(actual_pnl) + gas_cost), 0) as totalLoss
    FROM trades WHERE timestamp >= ? AND actual_pnl < 0 AND status != 'paper'
  `).get(todayStart) as any;

  const isPaused = getSystemState('system_paused') === 'true';
  const isKilled = getSystemState('kill_switch') === 'true';
  // Default risk params from contract
  const maxTrade = '10 ETH';
  const maxDailyLoss = '0.5 ETH';
  const loss = todayLoss?.totalLoss ?? 0;

  ctx.reply(
    `🛡 RISK STATUS\n━━━━━━━━━━━━━━━━━━━\n` +
    `  System    ${isKilled ? '🛑 KILLED' : isPaused ? '🔴 PAUSED' : '🟢 ACTIVE'}\n` +
    `  Max trade ${maxTrade}\n` +
    `  Daily cap ${maxDailyLoss}\n` +
    `  Used      $${loss.toFixed(2)}\n` +
    `  Kill sw   ${isKilled ? 'ENGAGED' : 'off'}`
  );
});
```

**Step 8: Add /kill and /unkill commands**

```typescript
bot.command('kill', (ctx) => {
  setSystemState('system_paused', 'true');
  setSystemState('kill_switch', 'true');
  insertAgentDecision({
    timestamp: Math.floor(Date.now() / 1000),
    decision: 'KILL_SWITCH',
    pairId: null,
    chain: 'all',
    reasoning: 'Kill switch engaged via Telegram',
    oldValue: 'false',
    newValue: 'true'
  });
  insertIncident({
    timestamp: Math.floor(Date.now() / 1000),
    severity: 'CRITICAL',
    category: 'kill_switch',
    chain: null,
    summary: 'Kill switch engaged by operator',
    detailsJson: '{}',
    autoAction: 'system_paused + kill_switch',
    status: 'open',
  });
  ctx.reply('🛑 KILL SWITCH ENGAGED\n  All trading stopped\n  Use /unkill then /resume to restart');
});

bot.command('unkill', (ctx) => {
  setSystemState('kill_switch', 'false');
  resolveIncidentsByCategory('kill_switch', null, 'operator disengaged');
  insertAgentDecision({
    timestamp: Math.floor(Date.now() / 1000),
    decision: 'KILL_SWITCH_DISENGAGED',
    pairId: null,
    chain: 'all',
    reasoning: 'Kill switch disengaged via Telegram',
    oldValue: 'true',
    newValue: 'false'
  });
  ctx.reply('✅ Kill switch disengaged\n  System still paused — use /resume to restart');
});
```

Update `/resume` to check kill switch:

```typescript
bot.command('resume', (ctx) => {
  const isKilled = getSystemState('kill_switch') === 'true';
  if (isKilled) {
    return ctx.reply('🛑 Kill switch is engaged. Use /unkill first.');
  }
  // ... existing resume logic
});
```

**Step 9: Add /diag command**

```typescript
bot.command('diag', async (ctx) => {
  try {
    const heartbeats = getHeartbeats();
    const now = Math.floor(Date.now() / 1000);
    const chains = ['base', 'arbitrum', 'zksync'];
    const openIncidents = getOpenIncidents();

    let msg = `🔍 DIAGNOSTIC · ${new Date().toISOString().slice(0, 19)}Z\n━━━━━━━━━━━━━━━━━━━\n`;

    // PM2 check
    try {
      const scanners = await getPm2Scanners();
      const online = scanners.filter(s => s.status === 'online').length;
      const total = scanners.length;
      msg += `  PM2         ${online === total ? '✅' : '🔴'} ${online}/${total} online\n`;
    } catch {
      msg += `  PM2         🔴 Unable to check\n`;
    }

    // Per-chain heartbeat + health
    for (const chain of chains) {
      const hb = heartbeats.find(h => h.chain === chain);
      if (!hb) {
        msg += `  ${chain.padEnd(10)}  ⚪ No data\n`;
        continue;
      }
      const age = now - hb.timestamp;
      const icon = age < 180 ? '✅' : '🔴';
      msg += `  ${chain.padEnd(10)}  ${icon} ${age}s ago · ${hb.poolsCount} pools\n`;

      const health = parseScannerHealth(chain);
      if (health) {
        const pIcon = health.price?.healthy ? '✅' : '⚠️';
        const pAge = health.price?.freshnessMs ? `${Math.round(health.price.freshnessMs / 60000)}min` : '?';
        msg += `  Price ${chain.slice(0,3)}   ${pIcon} ${health.price?.source ?? '?'} · ${pAge} old\n`;
      }
    }

    // RPC + DB (aggregate)
    let rpcOk = true;
    let dbOk = true;
    for (const chain of chains) {
      const health = parseScannerHealth(chain);
      if (health?.rpc?.healthy === false) rpcOk = false;
      if (health?.dbWrite?.healthy === false) dbOk = false;
    }
    msg += `  RPC         ${rpcOk ? '✅' : '⚠️'} ${rpcOk ? 'All primary' : 'Fallback active'}\n`;
    msg += `  DB          ${dbOk ? '✅' : '🔴'} ${dbOk ? 'All writes healthy' : 'Write failures'}\n`;

    // Open incidents
    if (openIncidents.length > 0) {
      msg += `  Incidents   ⚠️ ${openIncidents.length} open\n`;
      msg += `━━━━━━━━━━━━━━━━━━━\n`;
      for (const inc of openIncidents.slice(0, 5)) {
        const sIcon = inc.severity === 'CRITICAL' ? '🔴' : '⚠️';
        const age = now - inc.timestamp;
        const ageStr = age < 3600 ? `${Math.round(age / 60)}m` : `${Math.round(age / 3600)}h`;
        msg += `  #${inc.id} ${sIcon} ${inc.summary.slice(0, 40)} · ${ageStr} ago\n`;
      }
    } else {
      msg += `  Incidents   ✅ None open\n`;
    }

    await ctx.reply(msg);
  } catch (err: unknown) {
    log.error({ err }, '/diag command failed');
    await ctx.reply('❌ Diagnostic failed.');
  }
});
```

**Step 10: Add /watchdog command**

```typescript
bot.command('watchdog', (ctx) => {
  const args = (ctx.message as any)?.text?.split(' ') ?? [];
  const param = args[1];

  if (!param || param === 'status') {
    const interval = getSystemState('watchdog_interval_minutes') ?? '5';
    const lastRun = getSystemState('watchdog_last_run');
    const lastResult = getSystemState('watchdog_last_result') ?? 'never';
    ctx.reply(
      `🐕 WATCHDOG\n━━━━━━━━━━━━━━━━━━━\n` +
      `  Interval  ${interval === 'off' ? 'DISABLED' : `${interval}min`}\n` +
      `  Last run  ${lastRun ? new Date(parseInt(lastRun) * 1000).toISOString().slice(11, 19) + 'Z' : 'never'}\n` +
      `  Result    ${lastResult}`
    );
    return;
  }

  if (param === 'off') {
    setSystemState('watchdog_interval_minutes', 'off');
    ctx.reply('🐕 Watchdog DISABLED');
    return;
  }

  const minutes = parseInt(param, 10);
  if (isNaN(minutes) || minutes < 2 || minutes > 30) {
    ctx.reply('Usage: /watchdog [2-30|off|status]');
    return;
  }

  setSystemState('watchdog_interval_minutes', String(minutes));
  ctx.reply(`🐕 Watchdog interval set to ${minutes}min`);
});
```

**Step 11: Add imports for new DB functions**

At the top of telegram-bot.ts, add to the import from neroflash-shared:

```typescript
import {
  // ... existing imports ...
  insertIncident,
  resolveIncidentsByCategory,
  getOpenIncidents,
} from 'neroflash-shared';
```

**Step 12: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 13: Commit**

```bash
git add agent/src/interface/telegram-bot.ts
git commit -m "feat: overhaul Telegram commands — /pnl /risk /kill /diag /watchdog + clean format"
```

---

## Task 6: Wire Live Trade Push Alerts

**Files:**
- Modify: `agent/src/interface/telegram-bot.ts` (rewrite sendTradeAlert)

**Step 1: Rewrite sendTradeAlert with full context**

Replace the existing `sendTradeAlert` function:

```typescript
export function sendTradeAlert(trade: {
  id: number;
  chain: string;
  status: string;
  actualPnl: number;
  gasCost: number;
  flashFee: number;
  flashAmount: string;
  routeType: string;
  pairName: string;
  txHash: string;
}) {
  // Always send for live trades (not paper)
  const net = trade.actualPnl - trade.gasCost - trade.flashFee;

  if (trade.status === 'success' && trade.actualPnl > 0) {
    sendTelegramMessage(
      `🟢 WIN +$${trade.actualPnl.toFixed(2)} · ${trade.pairName} · ${trade.chain}\n` +
      `  ${trade.routeType} · ${trade.flashAmount} flash\n` +
      `  Gas $${trade.gasCost.toFixed(2)} · Net $${net.toFixed(2)}`
    );
  } else if (trade.status === 'reverted') {
    sendTelegramMessage(
      `🔻 REVERTED · ${trade.pairName} · ${trade.chain}\n` +
      `  ${trade.routeType} · Gas lost $${trade.gasCost.toFixed(2)}`
    );
  } else {
    sendTelegramMessage(
      `🔻 LOSS -$${Math.abs(net).toFixed(2)} · ${trade.pairName} · ${trade.chain}\n` +
      `  ${trade.routeType} · ${trade.flashAmount} flash\n` +
      `  Gas $${trade.gasCost.toFixed(2)} · Net $${net.toFixed(2)}`
    );
  }
}
```

**Step 2: Wire trade alerts in scanner route processor**

In `scanner/src/runtime/route-processor.ts`, in the `handleLiveRoute` function, after logging the trade, add a call to send the trade alert. This requires importing `sendTradeAlert` — but the scanner shouldn't import from the agent. Instead, the trade logger should emit an event or the ops agent should poll for new live trades.

**Better approach:** In the ops agent health monitor (runs every 60s), check for new live trades since last check and send alerts:

Add to `agent/src/index.ts` a new interval:

```typescript
// Live trade alert checker: 15s interval
let lastTradeAlertTs = Math.floor(Date.now() / 1000);
setInterval(() => {
  try {
    const trades = getTradesSince(lastTradeAlertTs).filter(t => t.status !== 'paper');
    for (const t of trades) {
      const pair = getPairById(t.pairId);
      const pairName = pair ? `${pair.tokenIn}/${pair.tokenOut}` : `Pair #${t.pairId}`;
      sendTradeAlert({
        id: t.id!,
        chain: t.chain,
        status: t.status,
        actualPnl: t.actualPnl,
        gasCost: t.gasCost,
        flashFee: t.flashFee,
        flashAmount: t.flashAmount,
        routeType: t.routeType,
        pairName,
        txHash: t.txHash,
      });
    }
    if (trades.length > 0) {
      lastTradeAlertTs = Math.max(...trades.map(t => t.timestamp));
    }
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : err }, 'Error in trade alert checker');
  }
}, 15 * 1000);
```

Add imports: `getPairById` from neroflash-shared, `sendTradeAlert` from telegram-bot.

**Step 3: Enable trade alerts by default**

In `agent/src/index.ts`, after `initDatabase()`:

```typescript
// Enable trade alerts by default for live
if (!getSystemState('telegram_trade_alerts')) {
  setSystemState('telegram_trade_alerts', 'true');
}
```

**Step 4: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 5: Commit**

```bash
git add agent/src/interface/telegram-bot.ts agent/src/index.ts
git commit -m "feat: wire live trade push alerts — win/loss/revert on every trade"
```

---

## Task 7: Add Hourly Summary Push

**Files:**
- Modify: `agent/src/index.ts` (add hourly interval)
- Modify: `agent/src/interface/telegram-bot.ts` (add sendHourlySummary function)

**Step 1: Add sendHourlySummary to telegram-bot.ts**

```typescript
export function sendHourlySummary() {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 3600;
  const hourStr = new Date((now - 3600) * 1000).toISOString().slice(11, 13) + ':00';
  const chains = ['base', 'arbitrum', 'zksync'];

  const summary = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN actual_pnl > 0 AND status != 'paper' THEN 1 ELSE 0 END) as wins,
      SUM(CASE WHEN actual_pnl <= 0 AND status != 'paper' THEN 1 ELSE 0 END) as losses,
      SUM(CASE WHEN status = 'reverted' THEN 1 ELSE 0 END) as reverts,
      SUM(CASE WHEN status != 'paper' THEN actual_pnl ELSE 0 END) as grossPnl,
      SUM(CASE WHEN status != 'paper' THEN gas_cost ELSE 0 END) as totalGas,
      SUM(CASE WHEN status != 'paper' THEN actual_pnl - gas_cost - flash_fee ELSE 0 END) as netPnl
    FROM trades WHERE timestamp >= ?
  `).get(since) as any;

  const total = summary?.total ?? 0;
  // Skip hourly summary if no live trades
  const liveTotal = (summary?.wins ?? 0) + (summary?.losses ?? 0) + (summary?.reverts ?? 0);
  if (liveTotal === 0) return;

  const wins = summary?.wins ?? 0;
  const losses = summary?.losses ?? 0;
  const reverts = summary?.reverts ?? 0;
  const wrPct = liveTotal > 0 ? ((wins / liveTotal) * 100).toFixed(0) : '0';
  const net = summary?.netPnl ?? 0;
  const gas = summary?.totalGas ?? 0;

  // Best trade
  const best = db.prepare(`
    SELECT actual_pnl, chain, route_type, pair_id
    FROM trades WHERE timestamp >= ? AND status != 'paper' AND actual_pnl > 0
    ORDER BY actual_pnl DESC LIMIT 1
  `).get(since) as any;

  let bestStr = '';
  if (best) {
    const pair = getPairById(best.pair_id);
    const pairName = pair ? `${pair.dexA}/${pair.dexB}` : `#${best.pair_id}`;
    bestStr = `\n  Best +$${best.actual_pnl.toFixed(2)} ${pairName}`;
  }

  sendTelegramMessage(
    `📊 HOUR · ${hourStr} UTC\n━━━━━━━━━━━━━━━━━━━\n` +
    `  ${wins}W · ${losses}L · ${reverts}R · ${wrPct}% WR\n` +
    `  Net $${net.toFixed(2)} · Gas $${gas.toFixed(2)}` +
    bestStr
  );
}
```

**Step 2: Add hourly interval in agent/src/index.ts**

Add after the trade alert checker interval:

```typescript
// Hourly summary: every hour on the hour
setInterval(() => {
  const now = new Date();
  if (now.getMinutes() < 5) { // fire in first 5 min of each hour
    const hourKey = `hourly_summary_${now.toISOString().slice(0, 13)}`;
    const lastSent = getSystemState(hourKey);
    if (!lastSent) {
      try {
        sendHourlySummary();
        setSystemState(hourKey, '1');
      } catch (err) {
        logger.error({ err: err instanceof Error ? err.message : err }, 'Error sending hourly summary');
      }
    }
  }
}, 60 * 1000); // check every minute
```

**Step 3: Rewrite sendDailySummary with clean format**

Replace the existing `sendDailySummary` function body with the approved format:

```typescript
// Build per-chain breakdown
let chainLines = '';
for (const chain of chains) {
  const row = db.prepare(`
    SELECT
      SUM(CASE WHEN actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
      SUM(CASE WHEN actual_pnl <= 0 THEN 1 ELSE 0 END) as losses,
      SUM(actual_pnl) - SUM(gas_cost) - SUM(flash_fee) as net
    FROM trades WHERE chain = ? AND timestamp >= ? AND status != 'paper'
  `).get(chain, since24h) as any;

  const w = row?.wins ?? 0;
  const l = row?.losses ?? 0;
  if (w + l === 0) continue;
  const n = row?.net ?? 0;
  chainLines += `  ${chain.padEnd(10)} ${w}W/${l}L  ${n >= 0 ? '+' : ''}$${n.toFixed(2)}\n`;
}

// ... build full message with approved format
```

**Step 4: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 5: Commit**

```bash
git add agent/src/interface/telegram-bot.ts agent/src/index.ts
git commit -m "feat: add hourly summary push + reformat daily summary"
```

---

## Task 8: Reformat Data Auditor Output

**Files:**
- Modify: `agent/src/monitoring/data-auditor.ts` (formatAuditReport function)

**Step 1: Rewrite formatAuditReport for clean format**

Replace the message template to be more concise:

```typescript
export function formatAuditReport(report: AuditReport): string {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);

  let msg = `🔍 AUDIT · ${dateStr}\n━━━━━━━━━━━━━━━━━━━\n`;

  for (const check of report.checks) {
    const icon = check.severity === 'pass' ? '✅' : check.severity === 'warn' ? '⚠️' : '🔴';
    msg += `  ${icon} ${check.name}\n`;
    if (check.severity !== 'pass') {
      msg += `     ${check.detail.slice(0, 60)}\n`;
    }
  }

  msg += `━━━━━━━━━━━━━━━━━━━\n`;
  msg += `  ✅ ${report.passCount} · ⚠️ ${report.warnCount} · 🔴 ${report.failCount}`;

  return msg;
}
```

**Step 2: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 3: Commit**

```bash
git add agent/src/monitoring/data-auditor.ts
git commit -m "feat: reformat audit report — concise clean output"
```

---

## Task 9: Reformat Pair Lifecycle Messages

**Files:**
- Modify: `agent/src/decisions/pair-lifecycle.ts`

**Step 1: Update the sendTelegramMessage call**

Find the lifecycle transition message and replace with clean format:

```typescript
sendTelegramMessage(
  `🛑 PAIR · #${pair.id} · ${pair.chain}\n` +
  `  ${pair.status} → ${newStatus}\n` +
  `  WR ${(kpis.winRate48h * 100).toFixed(1)}% · EV $${kpis.expectedValue48h.toFixed(2)} · ${kpis.totalReps} reps`
);
```

**Step 2: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 3: Commit**

```bash
git add agent/src/decisions/pair-lifecycle.ts
git commit -m "feat: reformat pair lifecycle messages — clean format"
```

---

## Task 10: VPS Infrastructure Setup

**Step 1: Install pm2-logrotate on VPS**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 "
pm2 install pm2-logrotate &&
pm2 set pm2-logrotate:max_size 10M &&
pm2 set pm2-logrotate:retain 5 &&
pm2 set pm2-logrotate:compress true &&
pm2 set pm2-logrotate:workerInterval 60 &&
echo 'pm2-logrotate configured'
"
```

**Step 2: Set up daily DB backup cron on VPS**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 "
mkdir -p /home/ubuntu/backups &&
(crontab -l 2>/dev/null; echo '0 0 * * * cp /home/ubuntu/data/neroflash.db /home/ubuntu/backups/neroflash-\$(date +\\%Y\\%m\\%d).db && find /home/ubuntu/backups -name \"neroflash-*.db\" -mtime +7 -delete') | crontab - &&
echo 'Daily backup cron configured' &&
crontab -l
"
```

**Step 3: Truncate old logs on VPS (clean slate)**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 "
> /home/ubuntu/logs/base-scanner-out.log &&
> /home/ubuntu/logs/arb-scanner-out.log &&
> /home/ubuntu/logs/zksync-scanner-out.log &&
> /home/ubuntu/logs/ops-agent-out.log &&
> /home/ubuntu/logs/base-scanner-error.log &&
> /home/ubuntu/logs/arb-scanner-error.log &&
> /home/ubuntu/logs/zksync-scanner-error.log &&
> /home/ubuntu/logs/ops-agent-error.log &&
echo 'All logs truncated — clean slate'
"
```

**Step 4: No commit needed (VPS-only changes)**

---

## Task 11: Deploy and Verify

**Step 1: Final build check**

```bash
npm run build
```

**Step 2: Push to main**

```bash
git push origin main
```

**Step 3: Deploy to VPS**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 \
  "cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all"
```

**Step 4: Verify all processes online**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 "pm2 status"
```
Expected: all 4 processes 'online'

**Step 5: Verify new commands work**

Send these from Telegram:
- `/status` — should show clean one-liner
- `/health` — should show reformatted per-chain health
- `/diag` — should show full diagnostic with incident status
- `/watchdog status` — should show interval and last run
- `/risk` — should show risk params

**Step 6: Verify logs are flowing**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 "sleep 15 && tail -5 /home/ubuntu/logs/ops-agent-out.log"
```

**Step 7: Update SYSTEM_STATUS.md**

Update `docs/status/SYSTEM_STATUS.md` to reflect:
- Telegram control panel overhauled
- Dead man's switch active
- Incidents table added
- Log rotation configured
- DB backup configured

**Step 8: Commit status update**

```bash
git add docs/status/SYSTEM_STATUS.md
git commit -m "docs: update status — telegram overhaul + watchdog live"
git push origin main
```

---

## Task 12: Set Up Watchdog Cron

After deployment is verified working, set up the Haiku watchdog cron using Claude Code's scheduled tasks. This runs locally, SSHs to VPS, checks health, writes incidents, and reports.

**Details deferred to operator confirmation — requires CronCreate tool.**
