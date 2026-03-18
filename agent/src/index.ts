import * as dotenv from 'dotenv';
import path from 'path';

// Load agent/.env (or infra/.env)
dotenv.config({ path: path.join(__dirname, '../../../infra/.env') });

import { initDatabase, closeDatabase, getSystemState, setSystemState } from 'neroflash-shared';
import { runUpdateKPIsEngine } from './kpi/engine';
import { evaluatePairLifecycle } from './decisions/pair-lifecycle';
import { runParameterOptimizer } from './decisions/parameter-optimizer';
import { runAnomalyDetector } from './decisions/anomaly-detector';
import { runChainAllocator } from './decisions/chain-allocator';
import { startFactoryMonitors } from './discovery/pool-factory-monitor';
import { initTelegramBot, sendDailySummary } from './interface/telegram-bot';
import { runHealthMonitor } from './monitoring/health-monitor';

async function main() {
  console.log('Starting NeroFlash Operations Agent...');
  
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
      console.error('Error in KPI Engine:', err);
    }
  }, 60 * 1000);

  // Pair Lifecycle: 5min interval
  setInterval(() => {
    try {
      evaluatePairLifecycle();
    } catch (err) {
      console.error('Error in Pair Lifecycle:', err);
    }
  }, 5 * 60 * 1000);

  // Parameter Optimizer & Chain Allocator: 15min interval
  setInterval(() => {
    try {
      runParameterOptimizer();
      runChainAllocator();
    } catch (err) {
      console.error('Error in Optimizer/Allocator:', err);
    }
  }, 15 * 60 * 1000);

  // Anomaly Detector: 60s interval
  setInterval(() => {
    try {
      runAnomalyDetector();
    } catch (err) {
      console.error('Error in Anomaly Detector:', err);
    }
  }, 60 * 1000);

  // Health Monitor: 60s interval (scanner heartbeat checks, graduation alerts)
  setInterval(() => {
    runHealthMonitor().catch((err) => {
      console.error('Error in Health Monitor:', err);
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
          console.error('Error sending daily summary:', err);
        }
      }
    }
  }, 60 * 60 * 1000);

  console.log('All agent loops started.');

  // Graceful shutdown
  const shutdown = () => {
    console.log('Shutting down Ops Agent...');
    closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error('Fatal agent error:', err);
  process.exit(1);
});
