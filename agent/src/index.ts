import * as dotenv from 'dotenv';
import path from 'path';

// Load infra/.env — __dirname is agent/dist, so ../../ reaches project root
dotenv.config({ path: path.join(__dirname, '../../infra/.env') });

import { initDatabase, closeDatabase, getSystemState, setSystemState } from 'neroflash-shared';
import logger from './logger';
import { runUpdateKPIsEngine } from './kpi/engine';
import { evaluatePairLifecycle } from './decisions/pair-lifecycle';
import { runParameterOptimizer } from './decisions/parameter-optimizer';
import { runAnomalyDetector } from './decisions/anomaly-detector';
import { runChainAllocator } from './decisions/chain-allocator';
import { startFactoryMonitors } from './discovery/pool-factory-monitor';
import { initTelegramBot, sendDailySummary } from './interface/telegram-bot';
import { runHealthMonitor } from './monitoring/health-monitor';

async function main() {
  logger.info('Starting NeroFlash Operations Agent...');

  // 1. Initialize DB
  initDatabase();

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

  // Daily Summary check (8am UTC)
  // Check every hour if it is 8am server time
  setInterval(() => {
    const now = new Date();
    if (now.getUTCHours() === 8) {
      const today = now.toISOString().slice(0, 10); // YYYY-MM-DD
      const lastSent = getSystemState('daily_summary_last_sent');
      if (lastSent !== today) {
        try {
          sendDailySummary();
          // Only mark as sent AFTER successful send — if send throws, retry next hour
          setSystemState('daily_summary_last_sent', today);
        } catch (err) {
          logger.error({ err: err instanceof Error ? err.message : err }, 'Error sending daily summary');
        }
      }
    }
  }, 60 * 60 * 1000);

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
