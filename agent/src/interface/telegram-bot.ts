import { Telegraf, Input } from 'telegraf';
import { exec } from 'child_process';
import { promisify } from 'util';
import {
  getSystemState,
  setSystemState,
  getActivePairs,
  getDb,
  insertAgentDecision,
  insertIncident,
  resolveIncidentsByCategory,
  getOpenIncidents,
  getHeartbeats,
  updatePairStatus,
  getTradesSince,
  getPairById,
  getChainConfig,
  getActiveChainNames,
  setPauseState,
  clearPauseState,
  getPauseState,
  getActivePauses,
  insertTelegramLog,
} from 'neroflash-shared';
import type { Trade, PauseState } from 'neroflash-shared';
import logger from '../logger';
import { calculateSystemKPIs } from '../kpi/engine';
import { parseScannerHealth } from '../monitoring/scanner-health-types';
import { runDataAudit, formatAuditReport } from '../monitoring/data-auditor';
import { stopFactoryMonitors, restartFactoryMonitors, areFactoryMonitorsStopped } from '../discovery/pool-factory-monitor';

const log = logger.child({ component: 'telegram-bot' });
const execAsync = promisify(exec);

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return `${hours}h ${minutes}m`;
}

const approvalQueue = new Map<string, { action: string; data: any; timestamp: number; description: string }>();

// Interactive scanner stop state
interface ScannerStopSession {
  scanners: { name: string; status: string; pid: number }[];
  timestamp: number;
}
const scannerStopSessions = new Map<string, ScannerStopSession>();

const NUMBER_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

async function getPm2Scanners(): Promise<{ name: string; status: string; pid: number }[]> {
  try {
    const { stdout } = await execAsync('pm2 jlist');
    const processes = JSON.parse(stdout) as { name: string; pm2_env: { status: string }; pid: number }[];
    return processes
      .filter(p => p.name.endsWith('-scanner'))
      .map(p => ({ name: p.name, status: p.pm2_env.status, pid: p.pid }));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : err }, 'Failed to list PM2 scanners');
    return [];
  }
}

let bot: Telegraf;

export function queueApproval(id: string, action: string, data: any, description: string) {
  approvalQueue.set(id, { action, data, timestamp: Date.now(), description });
  sendTelegramMessage(`🔐 *Approval Required*\nID: \`${id}\`\n${description}\n\nReply /approve ${id} or /reject ${id}`);
  setTimeout(() => approvalQueue.delete(id), 60 * 60 * 1000);
}

export function initTelegramBot(): Telegraf {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    log.warn('TELEGRAM_BOT_TOKEN not set — Telegram bot disabled. No commands or notifications will work.');
    // return stub bot
    return new Telegraf('stub:token');
  }

  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) {
    log.warn('TELEGRAM_CHAT_ID not set — notifications will not be delivered. Set TELEGRAM_CHAT_ID to enable outbound messages.');
  }

  bot = new Telegraf(token);

  // Auth middleware
  bot.use(async (ctx, next) => {
    if (ctx.from?.id.toString() !== chatId && ctx.chat?.id.toString() !== chatId) {
      log.warn({ fromId: ctx.from?.id, chatId: ctx.chat?.id, expectedChatId: chatId }, 'Unauthorized access attempt');
      await ctx.reply('⛔ Unauthorized. Your chat ID does not match TELEGRAM_CHAT_ID.');
      return;
    }
    return next();
  });

  bot.command('status', (ctx) => {
    const isPaused = getSystemState('system_paused') === 'true';
    const isKilled = getSystemState('kill_switch') === 'true';
    const heartbeats = getHeartbeats();
    const chains = heartbeats.map(h => `${h.chain} ${h.poolsCount}p`).join(' · ');
    const state = isKilled ? '🛑 KILLED' : isPaused ? '🔴 PAUSED' : '🟢 LIVE';

    const pauses = getActivePauses();
    let pauseInfo = '';
    if (isKilled) {
      pauseInfo = '\n🛑 KILL SWITCH — manual resume required';
    } else if (pauses.length > 0) {
      const pauseLines = pauses.map(p => {
        const remaining = Math.ceil((p.state.expiresAt - Date.now()) / 60_000);
        return `  ⏸ ${p.chain}: ${p.state.level} · ${remaining}m left · "${p.state.reason}"`;
      });
      pauseInfo = '\n' + pauseLines.join('\n');
    }

    ctx.reply(`${state} · ${chains || 'no scanners'}\n${new Date().toISOString().slice(0, 19)}Z${pauseInfo}`);
  });

  bot.command('kpis', (ctx) => {
    const kpis = calculateSystemKPIs();
    const msg = `📊 *System KPIs*\n\n` +
      `Active Pairs: ${kpis.activePairs}\n` +
      `Hourly Throughput: ${kpis.hourlyThroughput.toFixed(2)} wins/hr\n` +
      `Daily Net P&L: $${kpis.dailyNetPnl.toFixed(2)}\n` +
      `Conversion Rate (30d): ${(kpis.conversionRate30d * 100).toFixed(1)}%\n` +
      `Consecutive Neg Days: ${kpis.consecutiveNegDays}`;

    ctx.replyWithMarkdown(msg);
  });

  bot.command('pairs', (ctx) => {
    const pairs = getActivePairs();
    // Sort by EV (desc)
    pairs.sort((a, b) => b.ev48h - a.ev48h);

    const PAGE_SIZE = 10;
    const totalPages = Math.max(1, Math.ceil(pairs.length / PAGE_SIZE));

    // Parse optional page number from command args
    const args = (ctx.message as any)?.text?.split(' ') ?? [];
    const requestedPage = args.length > 1 ? parseInt(args[1], 10) : 1;
    const page = isNaN(requestedPage) || requestedPage < 1 ? 1 : Math.min(requestedPage, totalPages);

    const startIdx = (page - 1) * PAGE_SIZE;
    const slice = pairs.slice(startIdx, startIdx + PAGE_SIZE);

    if (slice.length === 0) {
      return ctx.reply('No active pairs found.');
    }

    let msg = `🏆 *Active Pairs (Page ${page} of ${totalPages})*\n\n`;
    slice.forEach((p, i) => {
      const globalIdx = startIdx + i + 1;
      const status = (p as any).status ?? 'paper';
      const wr = (p.winRate48h * 100).toFixed(1);
      const ev = p.ev48h.toFixed(2);
      msg += `${globalIdx}. [${p.chain}] ${p.dexA}/${p.dexB} [${status}] EV: $${ev} | WR: ${wr}%\n`;
    });

    if (totalPages > 1) {
      msg += `\nPage ${page} of ${totalPages}`;
    }

    ctx.replyWithMarkdown(msg);
  });

  bot.command('trades', (ctx) => {
    const args = (ctx.message as any)?.text?.split(' ') ?? [];
    const hours = args.length > 1 ? parseInt(args[1], 10) : 24;
    const windowHours = isNaN(hours) || hours < 1 ? 24 : Math.min(hours, 168); // cap at 7 days

    const db = getDb();
    const now = Math.floor(Date.now() / 1000);
    const since = now - windowHours * 3600;

    const summary = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'success' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl <= 0 THEN 1 ELSE 0 END) as losses,
        SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as paperPasses,
        SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simReverts,
        SUM(CASE WHEN status = 'reverted' THEN 1 ELSE 0 END) as reverts,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl > 0 THEN actual_pnl ELSE 0 END) as grossProfit,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN gas_cost ELSE 0 END) as totalGas,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl - gas_cost - flash_fee ELSE 0 END) as netPnl
      FROM trades
      WHERE timestamp >= ?
    `).get(since) as {
      total: number; wins: number; losses: number; reverts: number;
      paperPasses: number; simReverts: number;
      grossProfit: number | null; totalGas: number | null; netPnl: number | null;
    };

    const total = summary.total || 0;
    const wins = summary.wins || 0;
    const losses = summary.losses || 0;
    const reverts = summary.reverts || 0;
    const paperPasses = summary.paperPasses || 0;
    const simReverts = summary.simReverts || 0;
    const liveTotal = wins + losses + reverts;
    const winPct = liveTotal > 0 ? ((wins / liveTotal) * 100).toFixed(1) : '0.0';
    const grossProfit = summary.grossProfit || 0;
    const totalGas = summary.totalGas || 0;
    const netPnl = summary.netPnl || 0;

    if (total === 0) {
      return ctx.reply(`📊 TRADES · Last ${windowHours}h\n━━━━━━━━━━━━━━━━━━━\n  No trades in this window.`);
    }

    let msg = `📊 TRADES · Last ${windowHours}h\n━━━━━━━━━━━━━━━━━━━`;
    if (liveTotal > 0) {
      msg += `\n  LIVE  ${wins}W · ${losses}L · ${reverts}R · ${winPct}% WR`;
      msg += `\n  Net $${netPnl.toFixed(2)} · Gas $${totalGas.toFixed(2)}`;
    }
    if (paperPasses > 0 || simReverts > 0) {
      msg += `\n  PAPER  ${paperPasses} sim-pass · ${simReverts} sim-revert`;
    }
    msg += `\n━━━━━━━━━━━━━━━━━━━`;

    const recentTrades = db.prepare(`
      SELECT t.chain, t.status, t.actual_pnl, t.gas_cost, t.route_type, t.timestamp,
             p.dex_a, p.dex_b
      FROM trades t
      LEFT JOIN pairs p ON t.pair_id = p.id
      WHERE t.timestamp >= ?
      ORDER BY t.timestamp DESC
      LIMIT 5
    `).all(since) as { chain: string; status: string; actual_pnl: number; gas_cost: number; route_type: string; timestamp: number; dex_a: string | null; dex_b: string | null }[];

    recentTrades.forEach((t) => {
      const time = new Date(t.timestamp * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
      const isPaper = t.status === 'paper' || t.status === 'paper_reverted';
      const tag = isPaper ? '[PAPER] ' : '';
      const icon = isPaper ? '📋' : (t.actual_pnl > 0 ? '🟢' : '🔻');
      const pnlStr = isPaper ? (t.status === 'paper' ? 'sim-pass' : 'sim-revert') : (t.actual_pnl >= 0 ? `+$${t.actual_pnl.toFixed(2)}` : `-$${Math.abs(t.actual_pnl).toFixed(2)}`);
      const pairName = t.dex_a && t.dex_b ? `${t.dex_a}/${t.dex_b}` : 'unknown';
      msg += `\n${icon} ${tag}${pnlStr} · ${pairName} · ${t.chain}\n  ${t.route_type} · Gas $${t.gas_cost.toFixed(2)} · ${time}`;
    });

    ctx.reply(msg);
  });

  bot.command('stats', (ctx) => {
    const args = (ctx.message as any)?.text?.split(' ') ?? [];
    const hours = args.length > 1 ? parseInt(args[1], 10) : 24;
    const windowHours = isNaN(hours) || hours < 1 ? 24 : Math.min(hours, 168);

    const db = getDb();
    const now = Math.floor(Date.now() / 1000);
    const since = now - windowHours * 3600;

    const stats = db.prepare(`
      SELECT
        COUNT(*) as attempts,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
        AVG(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl > 0 THEN actual_pnl ELSE NULL END) as avgProfitPerWin,
        AVG(CASE WHEN status IN ('success', 'reverted', 'failed') THEN gas_cost ELSE NULL END) as avgGasPerAttempt,
        MAX(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl ELSE NULL END) as bestTrade,
        MIN(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl ELSE NULL END) as worstTrade
      FROM trades
      WHERE timestamp >= ?
    `).get(since) as {
      attempts: number; wins: number; avgProfitPerWin: number | null;
      avgGasPerAttempt: number | null; bestTrade: number | null; worstTrade: number | null;
    };

    const attempts = stats.attempts || 0;
    const wins = stats.wins || 0;
    const winPct = attempts > 0 ? ((wins / attempts) * 100).toFixed(1) : '0.0';

    if (attempts === 0) {
      return ctx.reply(`📊 STATS · LIVE · Last ${windowHours}h\n━━━━━━━━━━━━━━━━━━━\n  No live trades in this window.`);
    }

    const avgProfit = (stats.avgProfitPerWin || 0).toFixed(2);
    const avgGas = (stats.avgGasPerAttempt || 0).toFixed(2);
    const best = (stats.bestTrade || 0).toFixed(2);
    const worst = (stats.worstTrade || 0).toFixed(2);

    // Most active pair
    const topPair = db.prepare(`
      SELECT p.chain, p.dex_a, p.dex_b, COUNT(*) as trades
      FROM trades t
      JOIN pairs p ON t.pair_id = p.id
      WHERE t.timestamp >= ?
      GROUP BY t.pair_id
      ORDER BY trades DESC
      LIMIT 1
    `).get(since) as { chain: string; dex_a: string; dex_b: string; trades: number } | undefined;

    const topPairName = topPair ? `${topPair.dex_a}/${topPair.dex_b} [${topPair.chain}]` : 'none';

    const msg = `📊 STATS · LIVE · Last ${windowHours}h\n━━━━━━━━━━━━━━━━━━━\n  WR ${winPct}% (${wins}/${attempts})\n  Avg win +$${avgProfit} · Avg gas $${avgGas}\n  Best +$${best} · Worst $${worst}\n  Top pair: ${topPairName}`;

    ctx.reply(msg);
  });

  bot.command('pause', (ctx) => {
    const args = (ctx.message?.text ?? '').split(/\s+/).slice(1);
    // Parse: /pause <chain|all> [level] [duration] [reason...]
    // e.g., /pause base 1h investigating spread
    // e.g., /pause all 30m deploying new routes
    // e.g., /pause base all 2h full maintenance (chain=base, level=all)

    if (args.length < 1) {
      return ctx.reply('Usage: /pause <chain|all> [level] [duration] [reason]\nExamples:\n  /pause base 1h investigating spread\n  /pause all 30m deploying\n  /pause base all 2h full maintenance');
    }

    let chain = args[0].toLowerCase();
    let level: 'live' | 'all' = 'live';
    let durationStr = '1h';
    let argIdx = 1;

    // Check if chain is valid
    const validChains = ['base', 'arbitrum', 'all'];
    if (!validChains.includes(chain)) {
      return ctx.reply(`Unknown chain: ${chain}. Use: ${validChains.join(', ')}`);
    }

    // Check for optional level
    if (args[argIdx] === 'all' || args[argIdx] === 'live') {
      level = args[argIdx] as 'live' | 'all';
      argIdx++;
    }

    // Check for duration (matches patterns like 30m, 1h, 2h, 4h)
    if (args[argIdx] && /^\d+[mh]$/.test(args[argIdx])) {
      durationStr = args[argIdx];
      argIdx++;
    }

    // Rest is reason
    const reasonParts = args.slice(argIdx);
    const reason = reasonParts.length > 0 ? reasonParts.join(' ') : 'No reason provided';

    // Parse duration
    const match = durationStr.match(/^(\d+)([mh])$/);
    if (!match) {
      return ctx.reply('Invalid duration. Use format: 30m, 1h, 2h, etc.');
    }
    const amount = parseInt(match[1]);
    const unit = match[2];
    const durationMs = unit === 'h' ? amount * 3600_000 : amount * 60_000;
    const maxMs = 4 * 3600_000; // 4 hours max
    if (durationMs > maxMs) {
      return ctx.reply('Max pause duration is 4 hours.');
    }

    const now = Date.now();
    const expiresAt = now + durationMs;
    const pauseState: PauseState = {
      level,
      reason,
      expiresAt,
      pausedBy: 'operator',
      pausedAt: now
    };

    const chains = chain === 'all' ? ['base', 'arbitrum'] : [chain];
    for (const c of chains) {
      setPauseState(c, pauseState);
    }

    insertAgentDecision({
      timestamp: Math.floor(now / 1000),
      decision: 'PAUSE',
      pairId: null,
      chain: chain,
      reasoning: `${level} pause: ${reason} (${durationStr})`,
      oldValue: 'running',
      newValue: `paused_${level}`
    });

    const expiresIn = unit === 'h' ? `${amount}h` : `${amount}m`;
    const chainsStr = chains.join(', ');
    ctx.reply(`⏸ PAUSED\n  Chains: ${chainsStr}\n  Level: ${level}\n  Duration: ${expiresIn}\n  Reason: ${reason}\n  Auto-resumes: ${new Date(expiresAt).toISOString().slice(11, 16)} UTC`);
  });

  bot.command('resume', (ctx) => {
    const args = (ctx.message?.text ?? '').split(/\s+/).slice(1);
    const isKilled = getSystemState('kill_switch') === 'true';
    if (isKilled) {
      return ctx.reply('🛑 Kill switch is engaged. Use /unkill first.');
    }

    const chain = args[0]?.toLowerCase();
    const validChains = ['base', 'arbitrum', 'all'];

    if (chain && !validChains.includes(chain)) {
      return ctx.reply(`Unknown chain: ${chain}. Use: ${validChains.join(', ')} or no argument for all.`);
    }

    const chains = (!chain || chain === 'all') ? ['base', 'arbitrum'] : [chain];
    const resumed: string[] = [];
    for (const c of chains) {
      if (getPauseState(c)) {
        clearPauseState(c);
        resumed.push(c);
      }
    }

    // Also clear legacy system_paused if set
    if (getSystemState('system_paused') === 'true') {
      setSystemState('system_paused', 'false');
    }

    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'MANUAL_RESUME',
      pairId: null,
      chain: chain || 'all',
      reasoning: `Resumed by operator: ${resumed.join(', ') || 'no active pauses found'}`,
      oldValue: 'paused',
      newValue: 'running'
    });

    if (resumed.length === 0) {
      return ctx.reply('System is already running (no active pauses).');
    }
    ctx.reply(`▶️ RESUMED: ${resumed.join(', ')}`);
  });

  bot.command('approve', (ctx) => {
    const args = (ctx.message as any)?.text?.split(' ') ?? [];
    const id = args[1];
    if (!id) {
      return ctx.reply('Usage: /approve <id>');
    }
    const entry = approvalQueue.get(id);
    if (!entry) {
      return ctx.reply('No pending approval with that ID.');
    }
    approvalQueue.delete(id);
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'APPROVAL_GRANTED',
      pairId: null,
      chain: 'all',
      reasoning: `Approval granted via Telegram for action: ${entry.action}`,
      oldValue: 'pending',
      newValue: 'approved'
    });
    ctx.reply(`✅ Approval granted for ID: ${id}\nAction: ${entry.action}`);
  });

  bot.command('reject', (ctx) => {
    const args = (ctx.message as any)?.text?.split(' ') ?? [];
    const id = args[1];
    if (!id) {
      return ctx.reply('Usage: /reject <id>');
    }
    const entry = approvalQueue.get(id);
    if (!entry) {
      return ctx.reply('No pending approval with that ID.');
    }
    approvalQueue.delete(id);
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'APPROVAL_REJECTED',
      pairId: null,
      chain: 'all',
      reasoning: `Approval rejected via Telegram for action: ${entry.action}`,
      oldValue: 'pending',
      newValue: 'rejected'
    });
    ctx.reply(`❌ Approval rejected for ID: ${id}\nAction: ${entry.action}`);
  });

  bot.command('pending', (ctx) => {
    if (approvalQueue.size === 0) {
      return ctx.reply('No pending approvals.');
    }
    const now = Date.now();
    let msg = `🕐 *Pending Approvals (${approvalQueue.size})*\n\n`;
    approvalQueue.forEach((entry, id) => {
      const ageSeconds = Math.floor((now - entry.timestamp) / 1000);
      const ageMin = Math.floor(ageSeconds / 60);
      const ageSec = ageSeconds % 60;
      const ageStr = ageMin > 0 ? `${ageMin}m ${ageSec}s ago` : `${ageSec}s ago`;
      msg += `ID: \`${id}\`\nAction: ${entry.action}\nDesc: ${entry.description}\nAge: ${ageStr}\n\n`;
    });
    ctx.replyWithMarkdown(msg);
  });

  bot.command('health', async (ctx) => {
    try {
      const heartbeats = getHeartbeats();
      const now = Math.floor(Date.now() / 1000);
      const chains = getActiveChainNames();

      let msg = '🏥 *Scanner Health*\n\n';

      for (const chain of chains) {
        const hb = heartbeats.find(h => h.chain === chain);
        if (!hb) {
          msg += `${chain}: ⚪ No data\n\n`;
          continue;
        }
        const ageSec = now - hb.timestamp;
        const isHealthy = ageSec < 180;
        const icon = isHealthy ? '🟢' : '🔴';
        const ageStr = ageSec < 60 ? `${ageSec}s ago` : `${Math.floor(ageSec / 60)}m ago`;
        const uptime = formatUptime(hb.uptimeSeconds);
        msg += `${icon} *${chain}*: ${ageStr} | ${hb.poolsCount} pools | up ${uptime}\n`;

        const health = parseScannerHealth(chain);
        if (health) {
          const pIcon = health.price?.healthy ? '✅' : '⚠️';
          const pSrc = health.price?.source ?? '?';
          const pConf = health.price?.confidence ?? '?';
          msg += `  💰 Price: ${pIcon} ${pSrc} | ${pConf} conf\n`;

          const wsIcon = health.websocket?.connected ? '✅' : '❌';
          msg += `  🔌 WS: ${wsIcon} | ${health.websocket?.reconnectCount ?? 0} reconnects\n`;

          const chainConfig = getChainConfig(chain);
          const transportMode = chainConfig.supportsSubscriptions ? 'WebSocket' : 'HTTP Poll';
          msg += `  🔄 Transport: ${transportMode}\n`;

          const rpcIcon = health.rpc?.healthy ? '✅' : '⚠️';
          const lat = health.rpc?.lastLatencyMs != null ? `${health.rpc.lastLatencyMs}ms` : '?';
          msg += `  📡 RPC: ${rpcIcon} | ${lat}\n`;

          msg += `  💾 DB: ${health.dbWrite?.healthy ? '✅' : '❌'}\n`;

          if (health.routeStats) {
            msg += `  📊 Routes: ${health.routeStats.detected} eval | ${health.routeStats.accepted} accepted | ${health.routeStats.rejected} rejected\n`;
          }
          if (health.stuckLoop) {
            msg += `  🔴 STUCK LOOP detected\n`;
          }
        }
        msg += '\n';
      }

      await ctx.replyWithMarkdown(msg);
    } catch (err: unknown) {
      log.error({ err }, '/health command failed');
      await ctx.reply('❌ Failed to fetch health data.');
    }
  });

  bot.command('audit', async (ctx) => {
    try {
      const report = runDataAudit();
      const message = formatAuditReport(report);
      await ctx.replyWithMarkdown(message);
    } catch (err: unknown) {
      log.error({ err }, '/audit command failed');
      await ctx.reply('❌ Failed to run data audit.');
    }
  });

  bot.command('stopscanner', async (ctx) => {
    try {
      const scanners = await getPm2Scanners();
      if (scanners.length === 0) {
        return ctx.reply('No scanners found in PM2.');
      }

      const chatId = ctx.chat?.id.toString() ?? '';
      let msg = '🛑 *Stop Scanner*\nSelect a scanner to stop:\n\n';
      scanners.forEach((s, i) => {
        const statusIcon = s.status === 'online' ? '🟢' : s.status === 'stopped' ? '🔴' : '🟡';
        msg += `${NUMBER_EMOJIS[i]} ${statusIcon} ${s.name} (${s.status})\n`;
      });
      msg += '\nReply with the number to stop, or /cancel to abort.';

      scannerStopSessions.set(chatId, { scanners, timestamp: Date.now() });
      // Auto-expire after 2 minutes
      setTimeout(() => scannerStopSessions.delete(chatId), 2 * 60 * 1000);

      await ctx.replyWithMarkdown(msg);
    } catch (err: unknown) {
      log.error({ err }, '/stopscanner command failed');
      await ctx.reply('❌ Failed to list scanners.');
    }
  });

  bot.command('startscanner', async (ctx) => {
    try {
      const scanners = await getPm2Scanners();
      const stopped = scanners.filter(s => s.status !== 'online');
      if (stopped.length === 0) {
        return ctx.reply('All scanners are already running.');
      }

      let msg = '🟢 *Start Scanner*\nSelect a scanner to start:\n\n';
      stopped.forEach((s, i) => {
        msg += `${NUMBER_EMOJIS[i]} 🔴 ${s.name} (${s.status})\n`;
      });
      msg += '\nReply with the number to start, or /cancel to abort.';

      const chatId = ctx.chat?.id.toString() ?? '';
      // Re-use scannerStopSessions with a flag in the name convention
      scannerStopSessions.set(chatId, { scanners: stopped.map(s => ({ ...s, status: 'start_' + s.status })), timestamp: Date.now() });
      setTimeout(() => scannerStopSessions.delete(chatId), 2 * 60 * 1000);

      await ctx.replyWithMarkdown(msg);
    } catch (err: unknown) {
      log.error({ err }, '/startscanner command failed');
      await ctx.reply('❌ Failed to list scanners.');
    }
  });

  bot.command('cancel', (ctx) => {
    const chatId = ctx.chat?.id.toString() ?? '';
    if (scannerStopSessions.has(chatId)) {
      scannerStopSessions.delete(chatId);
      ctx.reply('Cancelled.');
    }
  });

  // ── /stopalchemy — One-shot shutdown of ALL Alchemy-billed services ──
  bot.command('stopalchemy', async (ctx) => {
    try {
      await ctx.reply('🛑 Shutting down all Alchemy services...');
      const results: string[] = [];
      const errors: string[] = [];

      // 1. Stop all scanner PM2 processes
      const scanners = await getPm2Scanners();
      const runningScanners = scanners.filter(s => s.status === 'online');
      for (const s of runningScanners) {
        try {
          await execAsync(`pm2 stop ${s.name}`);
          results.push(`✅ ${s.name} stopped`);
        } catch (err) {
          errors.push(`❌ ${s.name}: ${err instanceof Error ? err.message : err}`);
        }
      }
      if (runningScanners.length === 0) {
        results.push('ℹ️ All scanners already stopped');
      }

      // 2. Stop factory monitors (WebSocket + polling inside ops-agent)
      try {
        const stoppedMonitors = await stopFactoryMonitors();
        if (stoppedMonitors.length > 0) {
          results.push(`✅ Factory monitors stopped: ${stoppedMonitors.join(', ')}`);
        } else {
          results.push('ℹ️ Factory monitors already stopped');
        }
      } catch (err) {
        errors.push(`❌ Factory monitors: ${err instanceof Error ? err.message : err}`);
      }

      // 3. Save PM2 state so stopped services don't restart on reboot
      try {
        await execAsync('pm2 save');
        results.push('✅ PM2 state saved');
      } catch (err) {
        errors.push(`❌ PM2 save: ${err instanceof Error ? err.message : err}`);
      }

      // 4. Log the decision
      insertAgentDecision({
        timestamp: Math.floor(Date.now() / 1000),
        decision: 'STOP_ALL_ALCHEMY',
        pairId: null,
        chain: 'all',
        reasoning: 'All Alchemy-billed services stopped via /stopalchemy command',
        oldValue: 'running',
        newValue: 'stopped'
      });

      // 5. Report
      let msg = '🔴 *Alchemy Services Shutdown*\n━━━━━━━━━━━━━━━━━━━\n';
      msg += results.join('\n') + '\n';
      if (errors.length > 0) {
        msg += '\n⚠️ *Errors:*\n' + errors.join('\n') + '\n';
      }
      msg += '\n_Zero Alchemy API calls active._';
      msg += '\nUse /startalchemy to resume.';

      await ctx.replyWithMarkdown(msg);
      log.info({ results, errors }, 'All Alchemy services stopped via /stopalchemy');
    } catch (err: unknown) {
      log.error({ err }, '/stopalchemy command failed');
      await ctx.reply('❌ Failed to stop Alchemy services. Check logs.');
    }
  });

  // ── /startalchemy — Resume ALL Alchemy-billed services ──
  bot.command('startalchemy', async (ctx) => {
    try {
      await ctx.reply('🟢 Starting all Alchemy services...');
      const results: string[] = [];
      const errors: string[] = [];

      // 1. Restart factory monitors (WebSocket + polling inside ops-agent)
      try {
        await restartFactoryMonitors();
        results.push('✅ Factory monitors restarted');
      } catch (err) {
        errors.push(`❌ Factory monitors: ${err instanceof Error ? err.message : err}`);
      }

      // 2. Start all scanner PM2 processes
      const scanners = await getPm2Scanners();
      const stoppedScanners = scanners.filter(s => s.status !== 'online');
      for (const s of stoppedScanners) {
        try {
          await execAsync(`pm2 start ${s.name}`);
          results.push(`✅ ${s.name} started`);
        } catch (err) {
          errors.push(`❌ ${s.name}: ${err instanceof Error ? err.message : err}`);
        }
      }
      if (stoppedScanners.length === 0) {
        results.push('ℹ️ All scanners already running');
      }

      // 3. Save PM2 state
      try {
        await execAsync('pm2 save');
        results.push('✅ PM2 state saved');
      } catch (err) {
        errors.push(`❌ PM2 save: ${err instanceof Error ? err.message : err}`);
      }

      // 4. Log the decision
      insertAgentDecision({
        timestamp: Math.floor(Date.now() / 1000),
        decision: 'START_ALL_ALCHEMY',
        pairId: null,
        chain: 'all',
        reasoning: 'All Alchemy-billed services resumed via /startalchemy command',
        oldValue: 'stopped',
        newValue: 'running'
      });

      // 5. Report
      let msg = '🟢 *Alchemy Services Resumed*\n━━━━━━━━━━━━━━━━━━━\n';
      msg += results.join('\n') + '\n';
      if (errors.length > 0) {
        msg += '\n⚠️ *Errors:*\n' + errors.join('\n') + '\n';
      }
      msg += '\n_All Alchemy API calls active._';

      await ctx.replyWithMarkdown(msg);
      log.info({ results, errors }, 'All Alchemy services started via /startalchemy');
    } catch (err: unknown) {
      log.error({ err }, '/startalchemy command failed');
      await ctx.reply('❌ Failed to start Alchemy services. Check logs.');
    }
  });

  // Listen for numeric replies to scanner stop/start sessions
  bot.on('text', async (ctx, next) => {
    const chatId = ctx.chat?.id.toString() ?? '';
    const session = scannerStopSessions.get(chatId);

    if (!session) {
      return next();
    }

    const text = ctx.message.text.trim();
    const num = parseInt(text, 10);

    if (isNaN(num) || num < 1 || num > session.scanners.length) {
      await ctx.reply(`Please enter a number between 1 and ${session.scanners.length}, or /cancel.`);
      return;
    }

    const selected = session.scanners[num - 1];
    scannerStopSessions.delete(chatId);

    const isStartAction = selected.status.startsWith('start_');
    const pm2Action = isStartAction ? 'start' : 'stop';
    const actionVerb = isStartAction ? 'Starting' : 'Stopping';
    const actionPast = isStartAction ? 'started' : 'stopped';

    try {
      await ctx.reply(`${actionVerb} ${selected.name}...`);
      await execAsync(`pm2 ${pm2Action} ${selected.name}`);

      insertAgentDecision({
        timestamp: Math.floor(Date.now() / 1000),
        decision: isStartAction ? 'MANUAL_START_SCANNER' : 'MANUAL_STOP_SCANNER',
        pairId: null,
        chain: selected.name.replace('-scanner', ''),
        reasoning: `Scanner ${actionPast} via Telegram /${pm2Action}scanner command`,
        oldValue: selected.status.replace('start_', ''),
        newValue: actionPast
      });

      log.info({ scanner: selected.name, action: pm2Action }, `Scanner ${actionPast} via Telegram`);
      await ctx.reply(`✅ ${selected.name} ${actionPast}.`);
    } catch (err: unknown) {
      log.error({ err: err instanceof Error ? err.message : err, scanner: selected.name }, `Failed to ${pm2Action} scanner`);
      await ctx.reply(`❌ Failed to ${pm2Action} ${selected.name}. Check logs.`);
    }
  });

  bot.command('paper', async (ctx) => {
    try {
      const heartbeats = getHeartbeats();
      const db = getDb();
      const now = Math.floor(Date.now() / 1000);
      const since24h = now - 24 * 3600;
      const chains = getActiveChainNames();

      let msg = '📋 *Paper Trading KPIs (24h)*\n\n';

      for (const chain of chains) {
        const hb = heartbeats.find(h => h.chain === chain);
        const health = parseScannerHealth(chain);
        msg += `*${chain}*\n`;

        if (!hb && !health) {
          msg += '  ⚪ No data\n\n';
          continue;
        }

        if (hb) {
          msg += `  Routes evaluated: ${hb.routesEvaluated}\n`;
          msg += `  Paper accepted: ${hb.paperTrades}\n`;
          const rejRate = hb.routesEvaluated > 0
            ? ((1 - hb.paperTrades / hb.routesEvaluated) * 100).toFixed(1)
            : '0.0';
          msg += `  Rejection rate: ${rejRate}%\n`;
        }

        const paperRow = db.prepare(`
          SELECT COUNT(*) as cnt, AVG(detection_ms) as avgDet, AVG(expected_pnl) as avgEv
          FROM trades WHERE chain = ? AND status IN ('paper', 'paper_reverted') AND timestamp >= ?
        `).get(chain, since24h) as { cnt: number; avgDet: number | null; avgEv: number | null };

        if (paperRow.cnt > 0) {
          msg += `  Avg detection latency: ${paperRow.avgDet?.toFixed(0) ?? '?'}ms\n`;
          msg += `  Avg expected P\&L: $${paperRow.avgEv?.toFixed(4) ?? '0'}\n`;
        }

        if (health?.routeStats?.rejectionReasons) {
          const sorted = Object.entries(health.routeStats.rejectionReasons)
            .sort(([, a], [, b]) => (b as number) - (a as number))
            .slice(0, 5);
          if (sorted.length > 0) {
            msg += '  🚫 Top rejections:\n';
            for (const [reason, count] of sorted) {
              msg += `    ${reason}: ${count}\n`;
            }
          }
        }
        msg += '\n';
      }

      await ctx.replyWithMarkdown(msg);
    } catch (err: unknown) {
      log.error({ err }, '/paper command failed');
      await ctx.reply('❌ Failed to fetch paper KPIs.');
    }
  });

  bot.command('graduated', (ctx) => {
    const db = getDb();
    // Use explicit column aliases to match snake_case DB columns
    const graduated = db.prepare(`
      SELECT id, chain, dex_a, dex_b, total_reps, win_rate_48h, ev_48h
      FROM pairs
      WHERE status = 'paper' AND total_reps >= 50 AND win_rate_48h > 0.08 AND ev_48h > 0.50
      ORDER BY ev_48h DESC
    `).all() as { id: number; chain: string; dex_a: string; dex_b: string; total_reps: number; win_rate_48h: number; ev_48h: number }[];

    if (graduated.length === 0) {
      return ctx.reply('No pairs have graduated yet.');
    }

    let msg = '🎓 *Graduated Pairs (Ready for Live)*\n\n';
    graduated.forEach((p, i) => {
      const wr = (p.win_rate_48h * 100).toFixed(1);
      msg += `${i + 1}. Pair #${p.id} [${p.chain}] ${p.dex_a}/${p.dex_b}\n`;
      msg += `   Reps: ${p.total_reps} | WR: ${wr}% | EV: $${p.ev_48h.toFixed(2)}\n`;
      msg += `   → /golive ${p.id}\n\n`;
    });

    ctx.replyWithMarkdown(msg);
  });

  bot.command('golive', (ctx) => {
    const args = (ctx.message as any)?.text?.split(' ') ?? [];
    const pairIdStr = args[1];
    if (!pairIdStr) {
      return ctx.reply('Usage: /golive <pair_id>');
    }
    const pairId = parseInt(pairIdStr, 10);
    if (isNaN(pairId)) {
      return ctx.reply('Invalid pair ID.');
    }

    // Query with explicit columns to avoid camelCase/snake_case mismatch
    const db = getDb();
    const pair = db.prepare(`
      SELECT id, chain, dex_a, dex_b, status, total_reps, win_rate_48h, ev_48h
      FROM pairs WHERE id = ?
    `).get(pairId) as { id: number; chain: string; dex_a: string; dex_b: string; status: string; total_reps: number; win_rate_48h: number; ev_48h: number } | undefined;

    if (!pair) {
      return ctx.reply(`Pair #${pairId} not found.`);
    }
    if (pair.status !== 'paper') {
      return ctx.reply(`Pair #${pairId} is in '${pair.status}' status, not 'paper'. Only paper pairs can go live.`);
    }
    if (pair.total_reps < 50 || pair.win_rate_48h <= 0.08) {
      return ctx.reply(`Pair #${pairId} hasn't met graduation criteria (need ≥50 reps, >8% WR). Current: ${pair.total_reps} reps, ${(pair.win_rate_48h * 100).toFixed(1)}% WR.`);
    }

    updatePairStatus(pairId, 'live');
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'MANUAL_GO_LIVE',
      pairId,
      chain: pair.chain,
      reasoning: `Manual go-live via Telegram. Reps: ${pair.total_reps}, WR: ${(pair.win_rate_48h * 100).toFixed(1)}%, EV: $${pair.ev_48h.toFixed(2)}`,
      oldValue: 'paper',
      newValue: 'live'
    });

    ctx.reply(`✅ Pair #${pairId} [${pair.chain}] ${pair.dex_a}/${pair.dex_b} is now LIVE.\n\n⚠️ Note: Live trading requires deployed contract + funded wallet. This pair will be tracked as 'live' but actual execution depends on pre-live blockers being resolved.`);
  });

  bot.command('csv', async (ctx) => {
    try {
      const args = (ctx.message as { text?: string })?.text?.split(' ') ?? [];
      const parsed = args.length > 1 ? parseInt(args[1], 10) : 24;
      const hours = isNaN(parsed) || parsed < 1 ? 24 : Math.min(parsed, 720);

      const now = Math.floor(Date.now() / 1000);
      const since = now - hours * 3600;

      const trades = getTradesSince(since);

      if (trades.length === 0) {
        return ctx.reply(`No trades found in the last ${hours}h.`);
      }

      function escapeCsv(value: string): string {
        if (value.includes(',') || value.includes('"') || value.includes('\n')) {
          return `"${value.replace(/"/g, '""')}"`;
        }
        return value;
      }

      const headers = [
        'timestamp',
        'chain',
        'pair_id',
        'route_type',
        'status',
        'flash_amount',
        'expected_pnl',
        'actual_pnl',
        'gas_cost',
        'flash_fee',
        'net_pnl',
        'tx_hash',
        'block_number',
      ];

      const rows = trades.map((t: Trade) => {
        const netPnl = t.actualPnl - t.gasCost - t.flashFee;
        return [
          new Date(t.timestamp * 1000).toISOString(),
          escapeCsv(t.chain),
          String(t.pairId),
          escapeCsv(t.routeType),
          escapeCsv(t.status),
          escapeCsv(t.flashAmount),
          t.expectedPnl.toFixed(6),
          t.actualPnl.toFixed(6),
          t.gasCost.toFixed(6),
          t.flashFee.toFixed(6),
          netPnl.toFixed(6),
          escapeCsv(t.txHash),
          String(t.blockNumber),
        ].join(',');
      });

      const csvContent = [headers.join(','), ...rows].join('\n');
      const filename = `trades_${hours}h.csv`;

      await ctx.replyWithDocument(Input.fromBuffer(Buffer.from(csvContent), filename));
    } catch (err: unknown) {
      log.error({ err: err instanceof Error ? err.message : err }, 'Failed to generate CSV export');
      ctx.reply('Error generating CSV export. Check logs for details.');
    }
  });

  bot.command('pnl', (ctx) => {
    const db = getDb();
    const now = Math.floor(Date.now() / 1000);
    const todayStart = now - (now % 86400);

    const today = db.prepare(`
      SELECT
        SUM(CASE WHEN actual_pnl > 0 THEN actual_pnl ELSE 0 END) as grossProfit,
        SUM(gas_cost) as totalGas,
        SUM(flash_fee) as totalFees,
        SUM(actual_pnl) - SUM(gas_cost) - SUM(flash_fee) as netPnl,
        COUNT(*) as trades,
        SUM(CASE WHEN actual_pnl > 0 THEN 1 ELSE 0 END) as wins
      FROM trades WHERE timestamp >= ? AND status IN ('success', 'reverted', 'failed')
    `).get(todayStart) as any;

    const cumulative = db.prepare(`
      SELECT SUM(actual_pnl) - SUM(gas_cost) - SUM(flash_fee) as netPnl
      FROM trades WHERE status IN ('success', 'reverted', 'failed')
    `).get() as any;

    const net = today?.netPnl ?? 0;
    const cum = cumulative?.netPnl ?? 0;
    const trades = today?.trades ?? 0;
    const wins = today?.wins ?? 0;

    ctx.reply(
      `💰 P&L · LIVE · Today\n━━━━━━━━━━━━━━━━━━━\n` +
      `  Net      $${net.toFixed(2)}\n` +
      `  Gross    $${(today?.grossProfit ?? 0).toFixed(2)}\n` +
      `  Gas      -$${(today?.totalGas ?? 0).toFixed(2)}\n` +
      `  Fees     -$${(today?.totalFees ?? 0).toFixed(2)}\n` +
      `  Trades   ${trades} (${wins}W)\n` +
      `━━━━━━━━━━━━━━━━━━━\n` +
      `  Cumul    $${cum.toFixed(2)}`
    );
  });

  bot.command('risk', (ctx) => {
    const db = getDb();
    const now = Math.floor(Date.now() / 1000);
    const todayStart = now - (now % 86400);

    const todayLoss = db.prepare(`
      SELECT COALESCE(SUM(ABS(actual_pnl) + gas_cost), 0) as totalLoss
      FROM trades WHERE timestamp >= ? AND actual_pnl < 0 AND status IN ('success', 'reverted', 'failed')
    `).get(todayStart) as any;

    const isPaused = getSystemState('system_paused') === 'true';
    const isKilled = getSystemState('kill_switch') === 'true';
    const maxTrade = '10 ETH';
    const maxDailyLoss = '0.5 ETH';
    const loss = todayLoss?.totalLoss ?? 0;

    ctx.reply(
      `🛡 RISK · LIVE\n━━━━━━━━━━━━━━━━━━━\n` +
      `  System    ${isKilled ? '🛑 KILLED' : isPaused ? '🔴 PAUSED' : '🟢 ACTIVE'}\n` +
      `  Max trade ${maxTrade}\n` +
      `  Daily cap ${maxDailyLoss}\n` +
      `  Used      $${loss.toFixed(2)}\n` +
      `  Kill sw   ${isKilled ? 'ENGAGED' : 'off'}`
    );
  });

  bot.command('kill', (ctx) => {
    setSystemState('kill_switch', 'true');
    // Clear any auto-resume pauses — kill is absolute
    for (const chain of ['base', 'arbitrum']) {
      clearPauseState(chain);
    }
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'KILL_SWITCH',
      pairId: null,
      chain: 'all',
      reasoning: 'Kill switch engaged by operator — manual resume required',
      oldValue: 'running',
      newValue: 'killed'
    });
    insertIncident({
      timestamp: Math.floor(Date.now() / 1000),
      severity: 'CRITICAL',
      category: 'kill_switch',
      chain: null,
      summary: 'Kill switch engaged by operator',
      detailsJson: '{}',
      autoAction: 'kill_switch',
      status: 'open',
    });
    ctx.reply('🛑 KILL SWITCH ENGAGED\n  All chains stopped\n  Manual resume required\n  Use /unkill then /resume');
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

  bot.command('golive', async (ctx) => {
    try {
      const args = (ctx.message as any)?.text?.split(' ') ?? [];
      const chain = args[1]?.toLowerCase();
      const activeChains = getActiveChainNames();

      if (!chain || !activeChains.includes(chain)) {
        await ctx.reply(`Usage: /golive <chain>\nActive chains: ${activeChains.join(', ')}`);
        return;
      }

      // Safety gate: check paper trade count
      const db = getDb();
      const stats = db.prepare(`
        SELECT COUNT(*) as total,
          COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) as wins
        FROM trades
        WHERE chain = ? AND status IN ('paper', 'paper_reverted')
      `).get(chain) as { total: number; wins: number };

      if (stats.total < 50) {
        await ctx.reply(
          `⚠️ SAFETY GATE: ${chain} has only ${stats.total}/50 paper trades.\n` +
          `  Complete at least 50 paper trades before going live.`
        );
        return;
      }

      const winRate = stats.total > 0 ? stats.wins / stats.total : 0;
      if (winRate < 0.08) {
        await ctx.reply(
          `⚠️ SAFETY GATE: ${chain} win rate is ${(winRate * 100).toFixed(1)}% (need ≥8%).\n` +
          `  Improve paper trade performance before going live.`
        );
        return;
      }

      const processName = `${chain}-scanner`;
      await execAsync(`pm2 restart ${processName} --update-env -- --chain ${chain}`);

      insertAgentDecision({
        timestamp: Math.floor(Date.now() / 1000),
        decision: 'GO_LIVE',
        pairId: null,
        chain,
        reasoning: `Live mode engaged via Telegram. Paper stats: ${stats.total} trades, ${(winRate * 100).toFixed(1)}% win rate.`,
        oldValue: 'paper',
        newValue: 'live'
      });

      log.info({ chain, paperTrades: stats.total, winRate }, 'Scanner switched to LIVE mode via Telegram');
      await ctx.reply(
        `🟢 ${chain.toUpperCase()} LIVE MODE ENGAGED\n━━━━━━━━━━━━━━━━━━━\n` +
        `  Paper trades  ${stats.total}\n` +
        `  Win rate      ${(winRate * 100).toFixed(1)}%\n` +
        `  Scanner restarted without --paper flag\n\n` +
        `  Use /gopaper ${chain} to revert`
      );
    } catch (err: unknown) {
      log.error({ err }, '/golive command failed');
      await ctx.reply('❌ Go-live failed. Check logs.');
    }
  });

  bot.command('gopaper', async (ctx) => {
    try {
      const args = (ctx.message as any)?.text?.split(' ') ?? [];
      const chain = args[1]?.toLowerCase();
      const activeChains = getActiveChainNames();

      if (!chain || !activeChains.includes(chain)) {
        await ctx.reply(`Usage: /gopaper <chain>\nActive chains: ${activeChains.join(', ')}`);
        return;
      }

      const processName = `${chain}-scanner`;
      await execAsync(`pm2 restart ${processName} --update-env -- --chain ${chain} --paper`);

      insertAgentDecision({
        timestamp: Math.floor(Date.now() / 1000),
        decision: 'GO_PAPER',
        pairId: null,
        chain,
        reasoning: 'Paper mode engaged via Telegram',
        oldValue: 'live',
        newValue: 'paper'
      });

      log.info({ chain }, 'Scanner switched to PAPER mode via Telegram');
      await ctx.reply(
        `📝 ${chain.toUpperCase()} PAPER MODE\n━━━━━━━━━━━━━━━━━━━\n` +
        `  Scanner restarted with --paper flag\n` +
        `  All trades will be simulated only\n\n` +
        `  Use /golive ${chain} to go live`
      );
    } catch (err: unknown) {
      log.error({ err }, '/gopaper command failed');
      await ctx.reply('❌ Go-paper failed. Check logs.');
    }
  });

  bot.command('diag', async (ctx) => {
    try {
      const heartbeats = getHeartbeats();
      const now = Math.floor(Date.now() / 1000);
      const chains = getActiveChainNames();
      const openIncidents = getOpenIncidents();

      let msg = `🔍 DIAGNOSTIC · ${new Date().toISOString().slice(0, 19)}Z\n━━━━━━━━━━━━━━━━━━━\n`;

      // Per-chain heartbeat
      for (const chain of chains) {
        const hb = heartbeats.find(h => h.chain === chain);
        if (!hb) {
          msg += `  ${chain.padEnd(10)}  ⚪ No data\n`;
          continue;
        }
        const age = now - hb.timestamp;
        const icon = age < 180 ? '✅' : '🔴';
        msg += `  ${chain.padEnd(10)}  ${icon} ${age}s ago · ${hb.poolsCount} pools\n`;
      }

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

  // Start bot
  bot.launch().catch((err: unknown) => log.error({ err: err instanceof Error ? err.message : err }, 'Telegram bot failed to launch'));

  // Enable graceful stop
  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));

  log.info('Telegram bot initialized.');
  return bot;
}

// getScannerHealthSummary replaced by shared parseScannerHealth in monitoring/scanner-health-types.ts

export interface TelegramMessageMeta {
  category?: 'incident' | 'lifecycle' | 'health' | 'command';
  severity?: 'CRITICAL' | 'WARNING' | 'INFO';
  chain?: string | null;
  incidentId?: number | null;
}

export function sendTelegramMessage(text: string, meta?: TelegramMessageMeta) {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chatId) return;

  // Infer category/severity from message content when not provided
  const category = meta?.category ?? inferCategory(text);
  const severity = meta?.severity ?? inferSeverity(text);

  insertTelegramLog({
    category,
    severity,
    message: text.replace(/[*_`]/g, ''),
    chain: meta?.chain ?? inferChain(text),
    incidentId: meta?.incidentId ?? null,
  });

  bot.telegram.sendMessage(chatId, text, { parse_mode: 'Markdown' })
    .catch(() => {
      // Retry without parse mode if Markdown fails
      bot.telegram.sendMessage(chatId, text.replace(/[*_`]/g, ''))
        .catch((err: unknown) => log.error({ err: err instanceof Error ? err.message : err }, 'Failed to send Telegram message'));
    });
}

function inferCategory(text: string): 'incident' | 'lifecycle' | 'health' | 'command' {
  if (/CRITICAL|WARNING|RECOVERED|Failures|Degraded|Quarantine|Scanner Down|DEAD MAN/i.test(text)) return 'incident';
  if (/GRADUATED|golive|gopaper|kill|unkill|Auto-resumed|deployed/i.test(text)) return 'lifecycle';
  if (/DAILY|summary|audit|status/i.test(text)) return 'health';
  return 'health';
}

function inferSeverity(text: string): 'CRITICAL' | 'WARNING' | 'INFO' {
  if (/🔴|CRITICAL|DEAD MAN|kill/i.test(text)) return 'CRITICAL';
  if (/⚠️|WARNING/i.test(text)) return 'WARNING';
  return 'INFO';
}

function inferChain(text: string): string | null {
  if (/\bbase\b/i.test(text)) return 'base';
  if (/\barbitrum\b/i.test(text)) return 'arbitrum';
  if (/\bzksync\b/i.test(text)) return 'zksync';
  return null;
}

// Daily summary — clean format with per-chain breakdown
export function sendDailySummary() {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since24h = now - 24 * 3600;
  const chains = getActiveChainNames();
  const dateStr = new Date().toISOString().slice(0, 10);

  let msg = `📊 DAILY · ${dateStr}\n━━━━━━━━━━━━━━━━━━━\n`;

  // Per-chain breakdown
  for (const chain of chains) {
    const row = db.prepare(`
      SELECT
        SUM(CASE WHEN actual_pnl > 0 AND status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as wins,
        SUM(CASE WHEN actual_pnl <= 0 AND status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as losses,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl - gas_cost - flash_fee ELSE 0 END) as netPnl
      FROM trades WHERE chain = ? AND timestamp >= ?
    `).get(chain, since24h) as { wins: number; losses: number; netPnl: number } | undefined;

    const wins = row?.wins ?? 0;
    const losses = row?.losses ?? 0;
    const net = row?.netPnl ?? 0;
    const sign = net >= 0 ? '+' : '';
    msg += `  ${chain.padEnd(10)}  ${wins}W/${losses}L  ${sign}$${net.toFixed(2)}\n`;
  }

  // Total line
  const totals = db.prepare(`
    SELECT
      SUM(CASE WHEN actual_pnl > 0 AND status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as wins,
      SUM(CASE WHEN actual_pnl <= 0 AND status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as losses,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl - gas_cost - flash_fee ELSE 0 END) as netPnl,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN gas_cost ELSE 0 END) as totalGas
    FROM trades WHERE timestamp >= ?
  `).get(since24h) as { wins: number; losses: number; netPnl: number; totalGas: number } | undefined;

  const totalWins = totals?.wins ?? 0;
  const totalLosses = totals?.losses ?? 0;
  const totalLive = totalWins + totalLosses;
  const totalNet = totals?.netPnl ?? 0;
  const totalGas = totals?.totalGas ?? 0;
  const wrPct = totalLive > 0 ? ((totalWins / totalLive) * 100).toFixed(0) : '0';
  const totalSign = totalNet >= 0 ? '+' : '';

  msg += `━━━━━━━━━━━━━━━━━━━\n`;
  msg += `  TOTAL  ${totalWins}W/${totalLosses}L  ${wrPct}% WR  ${totalSign}$${totalNet.toFixed(2)}\n`;
  msg += `  Gas $${totalGas.toFixed(2)}`;

  sendTelegramMessage(msg);
}

export function sendHourlySummary() {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 3600;
  const hourStr = new Date((now - 3600) * 1000).toISOString().slice(11, 13) + ':00';

  const summary = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN actual_pnl > 0 AND status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as wins,
      SUM(CASE WHEN actual_pnl <= 0 AND status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as losses,
      SUM(CASE WHEN status = 'reverted' THEN 1 ELSE 0 END) as reverts,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl ELSE 0 END) as grossPnl,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN gas_cost ELSE 0 END) as totalGas,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl - gas_cost - flash_fee ELSE 0 END) as netPnl
    FROM trades WHERE timestamp >= ?
  `).get(since) as any;

  const liveTotal = (summary?.wins ?? 0) + (summary?.losses ?? 0) + (summary?.reverts ?? 0);
  if (liveTotal === 0) return; // Skip if no live trades

  const wins = summary?.wins ?? 0;
  const losses = summary?.losses ?? 0;
  const reverts = summary?.reverts ?? 0;
  const wrPct = liveTotal > 0 ? ((wins / liveTotal) * 100).toFixed(0) : '0';
  const net = summary?.netPnl ?? 0;
  const gas = summary?.totalGas ?? 0;

  // Best trade
  const best = db.prepare(`
    SELECT actual_pnl, chain, route_type, pair_id
    FROM trades WHERE timestamp >= ? AND status IN ('success', 'reverted', 'failed') AND actual_pnl > 0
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

export function sendAnomalyAlert(type: string, chain: string, details: string, action: string) {
  sendTelegramMessage(`🚨 *ANOMALY: ${type}*\nChain: ${chain}\nDetails: ${details}\nAction: ${action}`);
}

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
