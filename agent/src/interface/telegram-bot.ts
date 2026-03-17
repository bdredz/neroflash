import { Telegraf } from 'telegraf';
import { 
  getSystemState, 
  setSystemState, 
  getActivePairs, 
  getDb, 
  insertAgentDecision 
} from 'neroflash-shared';
import { calculateSystemKPIs } from '../kpi/engine';

let bot: Telegraf;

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
    const top10 = pairs.slice(0, 10);
    
    if (top10.length === 0) {
      return ctx.reply('No active pairs found.');
    }

    let msg = `🏆 *Top 10 Pairs by EV*\n\n`;
    top10.forEach((p, i) => {
      msg += `${i+1}. [${p.chain}] ${p.dexA}/${p.dexB} EV: $${p.ev48h.toFixed(2)} | AR: ${(p.winRate48h*100).toFixed(1)}%\n`;
    });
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
