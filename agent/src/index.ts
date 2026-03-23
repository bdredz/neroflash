import 'dotenv/config';

import { initDatabase, closeDatabase, getSystemState, setSystemState, getTradesSince, getPairById } from 'neroflash-shared';
import logger from './logger';
import { runUpdateKPIsEngine } from './kpi/engine';
import { evaluatePairLifecycle } from './decisions/pair-lifecycle';
import { runParameterOptimizer } from './decisions/parameter-optimizer';
import { runAnomalyDetector } from './decisions/anomaly-detector';
import { runChainAllocator } from './decisions/chain-allocator';
import { startFactoryMonitors } from './discovery/pool-factory-monitor';
import { initTelegramBot, sendDailySummary, sendTradeAlert, sendHourlySummary } from './interface/telegram-bot';
import { runHealthMonitor } from './monitoring/health-monitor';
import { sendAuditReport } from './monitoring/data-auditor';
import { runAndAlertTradeOpsAudit } from './monitoring/trade-ops-auditor';
import { runTradeExport } from './monitoring/trade-exporter';
import { runSnapshotExport } from './monitoring/snapshot-builder';

async function main() {
  logger.info('Starting NeroFlash Operations Agent...');

  // 1. Initialize DB
  initDatabase();

  // Default: trade alerts enabled
  if (!getSystemState('telegram_trade_alerts')) {
    setSystemState('telegram_trade_alerts', 'true');
  }

  // 2. Initialize Telegram Bot
  initTelegramBot();

  // 3. Start Discovery (Factory Monitors)
  await startFactoryMonitors();

  // 4. Set interval loops

  // KPI Engine: 60s interval
  setInterval(() => {
    try {
      runUpdateKPIsEngine();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in KPI Engine');
    }
  }, 60 * 1000);

  // Pair Lifecycle: 5min interval
  setInterval(() => {
    try {
      evaluatePairLifecycle();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Pair Lifecycle');
    }
  }, 5 * 60 * 1000);

  // Parameter Optimizer & Chain Allocator: 15min interval
  setInterval(() => {
    try {
      runParameterOptimizer();
      runChainAllocator();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Optimizer/Allocator');
    }
  }, 15 * 60 * 1000);

  // Anomaly Detector: 60s interval
  setInterval(() => {
    try {
      runAnomalyDetector();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Anomaly Detector');
    }
  }, 60 * 1000);

  // Health Monitor: 60s interval (scanner heartbeat checks, graduation alerts)
  setInterval(() => {
    runHealthMonitor().catch((err: unknown) => {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Health Monitor');
    });
  }, 60 * 1000);

  // Data Quality Audit: 7 AM EST = 12:00 UTC
  // Check every 30 min so we don't miss the hour window
  setInterval(() => {
    const now = new Date();
    if (now.getUTCHours() === 12 && now.getUTCMinutes() < 30) {
      const today = now.toISOString().slice(0, 10);
      const lastSent = getSystemState('audit_last_sent');
      if (lastSent !== today) {
        try {
          sendAuditReport();
          setSystemState('audit_last_sent', today);
        } catch (err) {
          logger.error({ err: err instanceof Error ? err.message : err }, 'Error sending data audit');
        }
      }
    }
  }, 30 * 60 * 1000);

  // Daily Summary: noon EST = 17:00 UTC
  setInterval(() => {
    const now = new Date();
    if (now.getUTCHours() === 17 && now.getUTCMinutes() < 30) {
      const today = now.toISOString().slice(0, 10);
      const lastSent = getSystemState('daily_summary_last_sent');
      if (lastSent !== today) {
        try {
          sendDailySummary();
          setSystemState('daily_summary_last_sent', today);
        } catch (err) {
          logger.error({ err: err instanceof Error ? err.message : err }, 'Error sending daily summary');
        }
      }
    }
  }, 30 * 60 * 1000);

  // Trade Ops Auditor + Data Export: 30min interval
  setInterval(() => {
    runAndAlertTradeOpsAudit().catch((err: unknown) => {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Trade Ops Auditor');
    });
    try {
      runTradeExport();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Trade Exporter');
    }
    try {
      runSnapshotExport();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in Snapshot Builder');
    }
  }, 30 * 60 * 1000);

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

  // Run trade export on startup to catch up on missed trades
  setTimeout(() => {
    try { runTradeExport(); } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in startup trade export');
    }
    try { runSnapshotExport(); } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'Error in startup snapshot');
    }
  }, 5000);

  // Live trade alert checker: 15s interval
  let lastTradeAlertTs = Math.floor(Date.now() / 1000);
  setInterval(() => {
    try {
      const alertsEnabled = getSystemState('telegram_trade_alerts') === 'true';
      if (!alertsEnabled) return;
      const trades = getTradesSince(lastTradeAlertTs).filter(t => t.status === 'success' || t.status === 'reverted' || t.status === 'failed');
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

  // Hourly summary: every hour on the hour
  setInterval(() => {
    const now = new Date();
    if (now.getMinutes() < 5) {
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
  }, 60 * 1000);

  logger.info('All agent loops started.');

  // Graceful shutdown
  const shutdown = () => {
    logger.info('Shutting down Ops Agent...');
    closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  logger.error({ err: err instanceof Error ? err.message : err }, 'Fatal agent error');
  process.exit(1);
});
