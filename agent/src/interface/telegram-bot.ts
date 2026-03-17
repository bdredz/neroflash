import { Telegraf } from 'telegraf';
import {
  getSystemState,
  setSystemState,
  getActivePairs,
  getDb,
  insertAgentDecision
} from 'neroflash-shared';
import { calculateSystemKPIs } from '../kpi/engine';

const approvalQueue = new Map<string, { action: string; data: any; timestamp: number; description: string }>();

let bot: Telegraf;

export function queueApproval(id: string, action: string, data: any, description: string) {
  approvalQueue.set(id, { action, data, timestamp: Date.now(), description });
  sendTelegramMessage(`🔐 *Approval Required*\nID: \`${id}\`\n${description}\n\nReply /approve ${id} or /reject ${id}`);
  setTimeout(() => approvalQueue.delete(id), 60 * 60 * 1000);
}

export function initTelegramBot(): Telegraf {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn('TELEGRAM_BOT_TOKEN not set. Telegram bot disabled.');
    // return stub bot
    return new Telegraf('stub:token');
  }

  const chatId = process.env.TELEGRAM_CHAT_ID;
  bot = new Telegraf(token);

  // Auth middleware
  bot.use(async (ctx, next) => {
    if (ctx.from?.id.toString() !== chatId && ctx.chat?.id.toString() !== chatId) {
      console.log('Unauthorized access attempt:', ctx.from);
      return;
    }
    return next();
  });

  bot.command('status', (ctx) => {
    const isPaused = getSystemState('system_paused') === 'true';
    const msg = `System Status: ${isPaused ? '🔴 PAUSED' : '🟢 RUNNING'}\nTime: ${new Date().toISOString()}`;
    ctx.reply(msg);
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

  bot.command('pause', (ctx) => {
    setSystemState('system_paused', 'true');
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'MANUAL_PAUSE',
      pairId: null,
      chain: 'all',
      reasoning: 'Paused via Telegram command',
      oldValue: 'false',
      newValue: 'true'
    });
    ctx.reply('🔴 System PAUSED. No new trades will be executed.');
  });

  bot.command('resume', (ctx) => {
    // Basic resume without confirmation (for MVP)
    const isPaused = getSystemState('system_paused') === 'true';
    if (!isPaused) {
      return ctx.reply('System is already running.');
    }
    setSystemState('system_paused', 'false');
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'MANUAL_RESUME',
      pairId: null,
      chain: 'all',
      reasoning: 'Resumed via Telegram command',
      oldValue: 'true',
      newValue: 'false'
    });
    ctx.reply('🟢 System RESUMED. Scanners will continue execution.');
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

  // Start bot
  bot.launch().catch(err => console.error('Telegram bot failed to launch', err));

  // Enable graceful stop
  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));

  console.log('Telegram bot initialized.');
  return bot;
}

export function sendTelegramMessage(text: string) {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chatId) return;
  bot.telegram.sendMessage(chatId, text, { parse_mode: 'Markdown' }).catch(console.error);
}

// Daily summary to be called from index.ts at 8am UTC
export function sendDailySummary() {
  const kpis = calculateSystemKPIs();

  // MVP: just use kpis
  const msg = `📈 *Daily Summary (8am UTC)*\n\n` +
    `Net Profit: $${kpis.dailyNetPnl.toFixed(2)}\n` +
    `Active Pairs: ${kpis.activePairs}\n` +
    `Hourly Throughput: ${kpis.hourlyThroughput.toFixed(2)}`;

  sendTelegramMessage(msg);
}

export function sendAnomalyAlert(type: string, chain: string, details: string, action: string) {
  sendTelegramMessage(`🚨 *ANOMALY: ${type}*\nChain: ${chain}\nDetails: ${details}\nAction: ${action}`);
}

export function sendTradeAlert(tradeId: number, chain: string, profit: number, pairInfo: string) {
  const alertsEnabled = getSystemState('telegram_trade_alerts') === 'true';
  if (!alertsEnabled) return;
  sendTelegramMessage(`✅ Trade #${tradeId} on ${chain}: +$${profit.toFixed(2)} (${pairInfo})`);
}
