import {
  getDb,
  setSystemState,
  insertAgentDecision,
  Anomaly,
  getActiveChainNames
} from 'neroflash-shared';
import logger from '../logger';
import { calculateSystemKPIs, calculateChainKPIs } from '../kpi/engine';

const log = logger.child({ component: 'anomaly-detector' });

function triggerCriticalAnomaly(anomaly: Anomaly) {
  setSystemState('system_paused', 'true');
  const now = Math.floor(Date.now() / 1000);
  insertAgentDecision({
    timestamp: now,
    decision: 'SYSTEM_PAUSED',
    chain: anomaly.chain,
    pairId: null,
    reasoning: anomaly.details,
    oldValue: 'false',
    newValue: 'true'
  });
  log.warn({ anomaly }, 'Critical anomaly detected — system paused');
}

export function runAnomalyDetector(): Anomaly[] {
  const anomalies: Anomaly[] = [];
  const systemKpis = calculateSystemKPIs();
  const now = Math.floor(Date.now() / 1000);
  
  // 1. PnL streak (2+ neg days)
  if (systemKpis.consecutiveNegDays >= 2) {
    anomalies.push({
      type: 'pnl-streak',
      severity: 'critical',
      chain: 'all',
      details: `Overall PnL negative for ${systemKpis.consecutiveNegDays} consecutive days`,
      detectedAt: now
    });
  }

  // Chain specific checks
  const chains = getActiveChainNames();
  for (const chain of chains) {
    const chainKpis = calculateChainKPIs(chain);
    
    // 2. Gas spike (>25% ratio 24h)
    if (chainKpis.gasEfficiency > 0.25) {
      anomalies.push({
        type: 'gas-spike',
        severity: 'critical',
        chain,
        details: `Gas efficiency spiked to ${(chainKpis.gasEfficiency * 100).toFixed(1)}% (>25%)`,
        detectedAt: now
      });
    }
  }

  // 3. Z-score on daily P&L (>2 std devs below mean)
  const db = getDb();
  // Get last 30 daily PnLs
  const thirtyDaysAgo = now - 30 * 24 * 3600;
  
  // We approximate daily pnls by grouping by day (using timestamp / 86400)
  const dailyPnlsRows = db.prepare(`
    SELECT 
      CAST(timestamp / 86400 AS INTEGER) as day,
      SUM(CASE WHEN status = 'success' THEN actual_pnl - flash_fee ELSE 0 END) - SUM(gas_cost) as netPnl
    FROM trades
    WHERE timestamp >= ? AND status IN ('success', 'reverted', 'failed')
    GROUP BY day
    ORDER BY day ASC
  `).all(thirtyDaysAgo) as { day: number; netPnl: number }[];

  if (dailyPnlsRows.length >= 7) {
    const pnls = dailyPnlsRows.map(r => r.netPnl);
    const sum = pnls.reduce((a, b) => a + b, 0);
    const mean = sum / pnls.length;
    
    const variance = pnls.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / pnls.length;
    const stdDev = Math.sqrt(variance);
    
    const latestPnl = systemKpis.dailyNetPnl;
    
    if (stdDev > 0) {
      const zScore = (latestPnl - mean) / stdDev;
      if (zScore < -2) {
        anomalies.push({
          type: 'zscore-deviation',
          severity: 'critical',
          chain: 'all',
          details: `Daily PnL Z-Score ${zScore.toFixed(2)} (< -2 std devs)`,
          detectedAt: now
        });
      }
    }
  }

  const hasCritical = anomalies.some(a => a.severity === 'critical');
  if (hasCritical) {
    const criticals = anomalies.filter(a => a.severity === 'critical');
    triggerCriticalAnomaly(criticals[0]);
  }

  return anomalies;
}
