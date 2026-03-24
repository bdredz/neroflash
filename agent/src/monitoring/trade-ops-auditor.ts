import { getDb, getActiveChainNames, setSystemState, getActivePairs } from 'neroflash-shared';
import { sendTelegramMessage } from '../interface/telegram-bot';
import { parseScannerHealth } from './scanner-health-types';
import logger from '../logger';

const log = logger.child({ component: 'trade-ops-auditor' });

// ---------------------------------------------------------------------------
// Trade Ops Auditor — 30min cycle
//
// End-to-end integrity audit of the trade pipeline. Agent-first output:
// structured JSON in system_state, Telegram alerts only on failures.
//
// Design rule: every check must be falsifiable. If it always passes,
// it's not measuring anything. If it always fails, recalibrate.
// ---------------------------------------------------------------------------

type CheckSeverity = 'PASS' | 'WARN' | 'FAIL' | 'CRITICAL';

interface AuditCheck {
  name: string;
  severity: CheckSeverity;
  detail: string;
  value?: number;
}

export interface TradeOpsAuditResult {
  timestamp: number;
  windowSeconds: number;
  checks: AuditCheck[];
  passCount: number;
  warnCount: number;
  failCount: number;
  criticalCount: number;
  isDaily: boolean;
}

const ACTIVE_CHAINS = getActiveChainNames();
const WINDOW_30M = 1800;
const WINDOW_24H = 86400;

// ---------------------------------------------------------------------------
// Tier 1 checks — every 30 minutes
// ---------------------------------------------------------------------------

function checkRouteToPipelineFlow(): AuditCheck {
  // Are routes being evaluated but none accepted? Pipeline blockage.
  const issues: string[] = [];

  for (const chain of ACTIVE_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;

    const detected = health.routeStats?.detected ?? 0;
    const accepted = health.routeStats?.accepted ?? 0;

    // Only alert if significant route volume but zero acceptance
    if (detected > 100 && accepted === 0) {
      issues.push(`${chain}: ${detected} routes evaluated, 0 accepted`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Route→Trade pipeline', severity: 'CRITICAL', detail: issues.join(' · ') };
  }
  return { name: 'Route→Trade pipeline', severity: 'PASS', detail: 'Routes flowing to trades' };
}

function checkSimRevertRate(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;
  const issues: string[] = [];
  let worstRate = 0;

  for (const chain of ACTIVE_CHAINS) {
    const row = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as reverted
      FROM trades
      WHERE chain = ? AND status IN ('paper', 'paper_reverted') AND timestamp >= ?
    `).get(chain, since) as { total: number; reverted: number };

    if (row.total >= 5) {
      const rate = row.reverted / row.total;
      worstRate = Math.max(worstRate, rate);
      if (rate >= 0.95) {
        issues.push(`${chain}: ${(rate * 100).toFixed(0)}% revert (${row.reverted}/${row.total})`);
      }
    }
  }

  if (issues.length > 0) {
    return { name: 'Sim revert rate', severity: 'CRITICAL', detail: issues.join(' · '), value: worstRate };
  }
  return { name: 'Sim revert rate', severity: 'PASS', detail: `Worst: ${(worstRate * 100).toFixed(0)}%`, value: worstRate };
}

function checkTradeDataIntegrity(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;

  // Zero-trust: paper trades must always have actual_pnl=0 (no synthetic truth).
  // Regression = paper trade with actual_pnl != 0, meaning synthetic profit leaked back in.
  const badRow = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status = 'paper' AND actual_pnl != 0 AND timestamp >= ?
  `).get(since) as { count: number };

  if (badRow.count > 0) {
    return { name: 'Trade data integrity', severity: 'CRITICAL', detail: `${badRow.count} paper trades with actual_pnl!=0 — synthetic truth leakage regression`, value: badRow.count };
  }
  return { name: 'Trade data integrity', severity: 'PASS', detail: 'No integrity violations' };
}

function checkCostReconciliation(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;

  // Live trades must have non-zero gas and flash fee
  const row = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status IN ('success', 'reverted', 'failed')
      AND (gas_cost = 0 OR flash_fee = 0)
      AND timestamp >= ?
  `).get(since) as { count: number };

  if (row.count > 0) {
    return { name: 'Cost reconciliation', severity: 'FAIL', detail: `${row.count} live trades with zero gas or flash fee`, value: row.count };
  }
  return { name: 'Cost reconciliation', severity: 'PASS', detail: 'All costs recorded' };
}

function checkPairLinkage(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;

  const row = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE pair_id = 0 AND route_type != 'triangular' AND timestamp >= ?
  `).get(since) as { count: number };

  if (row.count > 0) {
    return { name: 'Pair linkage', severity: 'FAIL', detail: `${row.count} orphaned trades (pair_id=0)`, value: row.count };
  }
  return { name: 'Pair linkage', severity: 'PASS', detail: 'All trades linked' };
}

function checkBrainDecisionCoverage(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;

  const row = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE (brain_score IS NULL OR brain_decision IS NULL OR brain_decision = '')
      AND timestamp >= ?
      AND status IN ('paper', 'paper_reverted')
  `).get(since) as { count: number };

  const totalRow = db.prepare(`
    SELECT COUNT(*) as count FROM trades WHERE timestamp >= ?
  `).get(since) as { count: number };

  if (row.count > 0 && totalRow.count > 0) {
    const pct = ((row.count / totalRow.count) * 100).toFixed(0);
    return { name: 'Brain coverage', severity: 'WARN', detail: `${row.count}/${totalRow.count} trades (${pct}%) missing brain score/decision`, value: row.count };
  }
  return { name: 'Brain coverage', severity: 'PASS', detail: 'All trades have brain metadata' };
}

function checkExpectedVsActualDrift(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;

  // For sim-pass paper trades: how far is expected from simulated executable?
  // Zero-trust: paper actual_pnl is always 0; use simulated_executable_pnl for drift analysis
  const row = db.prepare(`
    SELECT
      COUNT(*) as count,
      AVG(ABS(expected_pnl - simulated_executable_pnl)) as avgDrift,
      AVG(CASE WHEN expected_pnl != 0 THEN ABS(expected_pnl - simulated_executable_pnl) / ABS(expected_pnl) ELSE NULL END) as avgDriftPct
    FROM trades
    WHERE status = 'paper' AND simulated_executable_pnl IS NOT NULL AND expected_pnl != 0 AND timestamp >= ?
  `).get(since) as { count: number; avgDrift: number | null; avgDriftPct: number | null };

  if (row.count === 0) {
    return { name: 'Estimate drift', severity: 'PASS', detail: 'No sim-pass trades in window' };
  }

  const driftPct = (row.avgDriftPct ?? 0) * 100;
  if (driftPct > 200) {
    return { name: 'Estimate drift', severity: 'WARN', detail: `${driftPct.toFixed(0)}% avg drift ($${row.avgDrift?.toFixed(4) ?? '?'}) — profitability calc may be unreliable`, value: driftPct };
  }
  return { name: 'Estimate drift', severity: 'PASS', detail: `${driftPct.toFixed(0)}% avg drift`, value: driftPct };
}

function checkTradeVolume(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_30M;
  const details: string[] = [];
  let totalTrades = 0;

  for (const chain of ACTIVE_CHAINS) {
    const row = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
        SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simFail,
        SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as live
      FROM trades WHERE chain = ? AND timestamp >= ?
    `).get(chain, since) as { total: number; simPass: number; simFail: number; live: number };

    totalTrades += row.total;
    if (row.total > 0) {
      details.push(`${chain}: ${row.simPass}p/${row.simFail}r/${row.live}L`);
    } else {
      details.push(`${chain}: 0`);
    }
  }

  return { name: 'Trade volume (30m)', severity: 'PASS', detail: details.join(' · '), value: totalTrades };
}

// ---------------------------------------------------------------------------
// Tier 2 checks — daily deep audit (runs at midnight UTC cycle)
// ---------------------------------------------------------------------------

function checkWinRateByRouteType(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_24H;

  const rows = db.prepare(`
    SELECT
      route_type,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN 1
               WHEN status = 'success' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
      ROUND(AVG(CASE
        WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN simulated_executable_pnl - gas_cost - flash_fee
        WHEN status IN ('success','reverted','failed') AND actual_pnl > 0 THEN actual_pnl - gas_cost - flash_fee
        ELSE -(gas_cost) END), 4) as avgNetPnl
    FROM trades
    WHERE timestamp >= ? AND status IN ('paper', 'paper_reverted', 'success', 'reverted', 'failed')
    GROUP BY route_type
    ORDER BY total DESC
  `).all(since) as Array<{ route_type: string; total: number; wins: number; avgNetPnl: number | null }>;

  if (rows.length === 0) {
    return { name: 'Win rate by route', severity: 'PASS', detail: 'No trades in 24h' };
  }

  const details = rows.map(r => {
    const winRate = r.total > 0 ? ((r.wins / r.total) * 100).toFixed(1) : '0';
    return `${r.route_type}: ${winRate}% (${r.wins}/${r.total}) EV $${(r.avgNetPnl ?? 0).toFixed(4)}`;
  });

  // Flag if any route type has >20 trades and 0% win rate
  const zeroWinRoutes = rows.filter(r => r.total >= 20 && r.wins === 0);
  if (zeroWinRoutes.length > 0) {
    return { name: 'Win rate by route', severity: 'WARN', detail: details.join(' · ') + ` — ${zeroWinRoutes.map(r => r.route_type).join(',')} at 0% wins` };
  }

  return { name: 'Win rate by route', severity: 'PASS', detail: details.join(' · ') };
}

function checkCumulativePnlTrajectory(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);

  // Check last 3 days of net P&L trend
  const days: Array<{ day: number; netPnl: number }> = [];
  for (let i = 0; i < 3; i++) {
    const end = now - i * WINDOW_24H;
    const start = end - WINDOW_24H;
    const row = db.prepare(`
      SELECT COALESCE(SUM(actual_pnl - gas_cost - flash_fee), 0) as netPnl
      FROM trades
      WHERE timestamp >= ? AND timestamp < ? AND status IN ('success', 'reverted', 'failed')
    `).get(start, end) as { netPnl: number };
    days.push({ day: i, netPnl: row.netPnl });
  }

  const allNegative = days.every(d => d.netPnl < 0) && days.some(d => d.netPnl !== 0);
  const details = days.map((d, i) => `D-${i}: $${d.netPnl.toFixed(2)}`).join(' · ');

  if (allNegative) {
    return { name: 'P&L trajectory', severity: 'WARN', detail: `3 consecutive negative days: ${details}` };
  }
  return { name: 'P&L trajectory', severity: 'PASS', detail: details };
}

function checkPairPromotionReadiness(): AuditCheck {
  const db = getDb();
  const pairs = getActivePairs();
  const ready: string[] = [];
  const stuck: string[] = [];

  for (const pair of pairs) {
    if (pair.status !== 'paper' || !pair.id) continue;

    const row = db.prepare(`
      SELECT COUNT(*) as total,
        SUM(CASE WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN 1
                 WHEN status = 'success' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins
      FROM trades WHERE pair_id = ? AND status IN ('paper', 'paper_reverted', 'success', 'reverted', 'failed')
    `).get(pair.id) as { total: number; wins: number };

    const winRate = row.total > 0 ? row.wins / row.total : 0;

    if (row.total >= 50 && winRate >= 0.08) {
      ready.push(`#${pair.id}(${row.total}t/${(winRate * 100).toFixed(0)}%)`);
    } else if (row.total >= 50 && winRate < 0.08) {
      stuck.push(`#${pair.id}(${row.total}t/${(winRate * 100).toFixed(0)}%)`);
    }
  }

  if (stuck.length > 0) {
    return { name: 'Pair promotion', severity: 'WARN', detail: `Ready: ${ready.length || 'none'} · Stuck (≥50t, <8% WR): ${stuck.join(', ')}` };
  }
  if (ready.length > 0) {
    return { name: 'Pair promotion', severity: 'PASS', detail: `${ready.length} pairs ready for /golive` };
  }
  return { name: 'Pair promotion', severity: 'PASS', detail: 'No pairs at graduation threshold yet' };
}

function checkFingerprintPerformance(): AuditCheck {
  const db = getDb();
  const since = Math.floor(Date.now() / 1000) - WINDOW_24H;

  const rows = db.prepare(`
    SELECT
      fingerprint,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN 1
               WHEN status = 'success' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
      ROUND(SUM(CASE
        WHEN status = 'paper' THEN COALESCE(simulated_executable_pnl, 0) - gas_cost - flash_fee
        WHEN status IN ('success','reverted','failed') THEN actual_pnl - gas_cost - flash_fee
        ELSE -(gas_cost) END), 4) as netPnl
    FROM trades
    WHERE timestamp >= ? AND fingerprint != '' AND fingerprint IS NOT NULL
      AND status IN ('paper', 'paper_reverted', 'success', 'reverted', 'failed')
    GROUP BY fingerprint
    HAVING total >= 5
    ORDER BY netPnl ASC
    LIMIT 5
  `).all(since) as Array<{ fingerprint: string; total: number; wins: number; netPnl: number }>;

  if (rows.length === 0) {
    return { name: 'Fingerprint perf', severity: 'PASS', detail: 'No fingerprints with ≥5 trades in 24h' };
  }

  const worst = rows[0];
  const details = rows.map(r =>
    `${r.fingerprint.slice(0, 12)}… ${r.wins}/${r.total}W $${r.netPnl.toFixed(2)}`
  ).join(' · ');

  if (worst.netPnl < -1 && worst.total >= 10) {
    return { name: 'Fingerprint perf', severity: 'WARN', detail: `Bottom 5: ${details}` };
  }
  return { name: 'Fingerprint perf', severity: 'PASS', detail: `Bottom 5: ${details}` };
}

function checkGasEfficiencyTrend(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);

  const recent = db.prepare(`
    SELECT AVG(gas_cost) as avg FROM trades
    WHERE timestamp >= ? AND status IN ('paper', 'paper_reverted', 'success', 'reverted', 'failed')
  `).get(now - WINDOW_24H) as { avg: number | null };

  const prior = db.prepare(`
    SELECT AVG(gas_cost) as avg FROM trades
    WHERE timestamp >= ? AND timestamp < ? AND status IN ('paper', 'paper_reverted', 'success', 'reverted', 'failed')
  `).get(now - 2 * WINDOW_24H, now - WINDOW_24H) as { avg: number | null };

  const recentAvg = recent.avg ?? 0;
  const priorAvg = prior.avg ?? 0;

  if (priorAvg === 0) {
    return { name: 'Gas efficiency', severity: 'PASS', detail: `Avg gas: $${recentAvg.toFixed(4)} (no prior data)`, value: recentAvg };
  }

  const changePct = ((recentAvg - priorAvg) / priorAvg) * 100;
  const detail = `$${recentAvg.toFixed(4)} (${changePct > 0 ? '+' : ''}${changePct.toFixed(0)}% vs prior 24h)`;

  if (changePct > 100) {
    return { name: 'Gas efficiency', severity: 'WARN', detail: `Gas doubled: ${detail}`, value: recentAvg };
  }
  return { name: 'Gas efficiency', severity: 'PASS', detail, value: recentAvg };
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function isDailyAuditDue(): boolean {
  const now = new Date();
  // Run daily deep audit at midnight UTC (first 30min window)
  return now.getUTCHours() === 0 && now.getUTCMinutes() < 30;
}

export function runTradeOpsAudit(): TradeOpsAuditResult {
  const isDaily = isDailyAuditDue();

  // Tier 1 — every 30 minutes
  const checks: AuditCheck[] = [
    checkRouteToPipelineFlow(),
    checkSimRevertRate(),
    checkTradeDataIntegrity(),
    checkCostReconciliation(),
    checkPairLinkage(),
    checkBrainDecisionCoverage(),
    checkExpectedVsActualDrift(),
    checkTradeVolume(),
  ];

  // Tier 2 — daily deep audit
  if (isDaily) {
    checks.push(
      checkWinRateByRouteType(),
      checkCumulativePnlTrajectory(),
      checkPairPromotionReadiness(),
      checkFingerprintPerformance(),
      checkGasEfficiencyTrend(),
    );
  }

  const result: TradeOpsAuditResult = {
    timestamp: Date.now(),
    windowSeconds: WINDOW_30M,
    checks,
    passCount: checks.filter(c => c.severity === 'PASS').length,
    warnCount: checks.filter(c => c.severity === 'WARN').length,
    failCount: checks.filter(c => c.severity === 'FAIL').length,
    criticalCount: checks.filter(c => c.severity === 'CRITICAL').length,
    isDaily,
  };

  // Write to system_state — agent-queryable
  setSystemState('trade_ops_audit_latest', JSON.stringify(result));
  if (isDaily) {
    setSystemState('trade_ops_audit_daily', JSON.stringify(result));
  }

  return result;
}

export async function runAndAlertTradeOpsAudit(): Promise<void> {
  try {
    const result = runTradeOpsAudit();

    log.info({
      pass: result.passCount,
      warn: result.warnCount,
      fail: result.failCount,
      critical: result.criticalCount,
      isDaily: result.isDaily,
    }, 'Trade ops audit complete');

    // Alert on CRITICAL or FAIL
    const alertChecks = result.checks.filter(c => c.severity === 'CRITICAL' || c.severity === 'FAIL');
    if (alertChecks.length > 0) {
      const lines = alertChecks.map(c => {
        const icon = c.severity === 'CRITICAL' ? '🔴' : '❌';
        return `  ${icon} ${c.name}: ${c.detail}`;
      });

      const msg = `🔍 TRADE OPS AUDIT${result.isDaily ? ' (DAILY)' : ''}\n━━━━━━━━━━━━━━━━━━━━━━━━\n${lines.join('\n')}\n━━━━━━━━━━━━━━━━━━━━━━━━\n  ✅ ${result.passCount} · ⚠️ ${result.warnCount} · ❌ ${result.failCount} · 🔴 ${result.criticalCount}`;

      await sendTelegramMessage(msg, { category: 'health', severity: result.criticalCount > 0 ? 'CRITICAL' : 'WARNING' });
    }
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : err }, 'Trade ops audit failed');
  }
}
