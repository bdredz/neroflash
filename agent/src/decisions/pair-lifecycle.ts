import {
  getDb,
  getActivePairs,
  getPairsByStatus,
  updatePairStatus,
  insertAgentDecision,
  Pair,
  PairKPIs,
  AgentDecision,
  Notification,
  getSystemState
} from 'neroflash-shared';
import logger from '../logger';
import { calculatePairKPIs } from '../kpi/engine';
import { sendTelegramMessage } from '../interface/telegram-bot';

const log = logger.child({ component: 'pair-lifecycle' });

function emitNotification(notification: Notification) {
  // To be implemented or handled by telegram bot
  log.info({ notification }, 'Notification emitted');
}

export function evaluatePairLifecycle() {
  const isPaused = getSystemState('system_paused') === 'true';
  if (isPaused) {
    log.info('System paused — skipping pair lifecycle evaluation');
    return;
  }

  // Use shared getters (which apply snakeToCamel mapping) instead of raw SELECT *
  const allPairs: Pair[] = [
    ...getPairsByStatus('discovered'),
    ...getPairsByStatus('paper'),
    ...getPairsByStatus('live'),
    ...getPairsByStatus('optimized'),
    ...getPairsByStatus('degraded'),
  ];
  const now = Math.floor(Date.now() / 1000);

  for (const pair of allPairs) {
    if (!pair.id) continue;
    
    const kpis: PairKPIs = calculatePairKPIs(pair.id);
    let newStatus = pair.status;
    let reasoning = '';

    if (pair.status === 'paper') {
      if (kpis.totalReps >= 50 && kpis.winRate48h > 0.08 && kpis.expectedValue48h > 0.50) {
        newStatus = 'live';
        reasoning = `Promoted to LIVE. reps: ${kpis.totalReps}, winRate: ${kpis.winRate48h.toFixed(2)}, ev: ${kpis.expectedValue48h.toFixed(2)}`;
      }
    } else if (pair.status === 'live') {
      if (kpis.liveReps >= 200 && kpis.winRate48h > 0.10 && kpis.expectedValue48h > 1.00) {
        newStatus = 'optimized';
        reasoning = `Promoted to OPTIMIZED. liveReps: ${kpis.liveReps}, winRate: ${kpis.winRate48h.toFixed(2)}, ev: ${kpis.expectedValue48h.toFixed(2)}`;
      } else if (kpis.winRate48h < 0.05) {
        newStatus = 'degraded';
        reasoning = `Degraded. winRate: ${kpis.winRate48h.toFixed(2)} (< 0.05)`;
      }
    } else if (pair.status === 'optimized') {
      if (kpis.winRate48h < 0.05) {
        newStatus = 'degraded';
        reasoning = `Degraded from OPTIMIZED. winRate: ${kpis.winRate48h.toFixed(2)} (< 0.05)`;
      }
    } else if (pair.status === 'degraded') {
      if (kpis.winRate48h > 0.08) {
        newStatus = 'live';
        reasoning = `Recovered to LIVE. winRate: ${kpis.winRate48h.toFixed(2)} (> 0.08)`;
      } else {
        const sevenDaysAgo = now - 7 * 24 * 3600;
        const stats7d = getDb().prepare(`
          SELECT 
            COUNT(*) as attempts,
            SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as wins
          FROM trades
          WHERE pair_id = ? AND timestamp >= ? AND status IN ('success', 'reverted', 'failed')
        `).get(pair.id, sevenDaysAgo) as { attempts: number; wins: number };
        
        const winRate7d = stats7d.attempts > 0 ? stats7d.wins / stats7d.attempts : 0;
        
        if (winRate7d < 0.01) {
          newStatus = 'archived';
          reasoning = `Archived. 7d winRate: ${winRate7d.toFixed(2)} (< 0.01)`;
        }
      }
    } else if (pair.status === 'discovered') {
      // Only promote to paper if the pair has minimum TVL
      if (pair.tvlUsd >= 50_000) {
        newStatus = 'paper';
        reasoning = `Moved from DISCOVERED to PAPER for testing (TVL: $${pair.tvlUsd.toFixed(0)})`;
      }
    }

    if (newStatus !== pair.status) {
      updatePairStatus(pair.id, newStatus);
      const decision: Omit<AgentDecision, 'id'> = {
        timestamp: now,
        decision: `STATUS_${newStatus.toUpperCase()}`,
        pairId: pair.id,
        chain: pair.chain,
        reasoning: JSON.stringify({ ...kpis, note: reasoning }),
        oldValue: pair.status,
        newValue: newStatus
      };
      insertAgentDecision(decision);

      sendTelegramMessage(
        `🛑 PAIR · #${pair.id} · ${pair.chain}\n` +
        `  ${pair.status} → ${newStatus}\n` +
        `  WR ${(kpis.winRate48h * 100).toFixed(1)}% · EV $${kpis.expectedValue48h.toFixed(2)} · ${kpis.totalReps} reps`
      );

      emitNotification({
        type: 'alert',
        severity: newStatus === 'archived' || newStatus === 'degraded' ? 'warning' : 'info',
        title: `Pair ${pair.id} Status Change: ${newStatus.toUpperCase()}`,
        message: `Pair ${pair.tokenIn}/${pair.tokenOut} on ${pair.chain} moved from ${pair.status.toUpperCase()} to ${newStatus.toUpperCase()}\nReason: ${reasoning}`,
        timestamp: now,
        requiresApproval: false,
        data: { pairId: pair.id, oldStatus: pair.status, newStatus }
      });
    }
  }
}
