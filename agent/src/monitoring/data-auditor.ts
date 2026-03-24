import { getDb, getActivePairs, getHeartbeats, getChainConfig, getActiveChainNames } from 'neroflash-shared';
import { parseScannerHealth } from './scanner-health-types';
import { sendTelegramMessage } from '../interface/telegram-bot';
import logger from '../logger';

const log = logger.child({ component: 'data-auditor' });

const EXPECTED_CHAINS = getActiveChainNames();

type Severity = 'PASS' | 'WARN' | 'FAIL' | 'INFO';

interface AuditCheck {
  name: string;
  severity: Severity;
  detail: string;
  section: 'pipeline' | 'progress' | 'infrastructure';
}

export interface AuditReport {
  timestamp: number;
  checks: AuditCheck[];
  passCount: number;
  warnCount: number;
  failCount: number;
  infoCount: number;
  phase: string;
}

// ---------------------------------------------------------------------------
// Phase detection
// ---------------------------------------------------------------------------

const PAPER_GRADUATION_THRESHOLD = 50;

function getSystemPhase(chain: string): 'paper-collecting' | 'paper-ready' | 'live' {
  const db = getDb();

  const liveRow = db.prepare(
    "SELECT COUNT(*) as count FROM trades WHERE chain = ? AND status IN ('success', 'reverted', 'failed')"
  ).get(chain) as { count: number };

  if (liveRow.count > 0) return 'live';

  const paperRow = db.prepare(
    "SELECT COUNT(*) as count FROM trades WHERE chain = ? AND status IN ('paper', 'paper_reverted')"
  ).get(chain) as { count: number };

  if (paperRow.count >= PAPER_GRADUATION_THRESHOLD) return 'paper-ready';
  return 'paper-collecting';
}

function getOverallPhase(): string {
  const phases = EXPECTED_CHAINS.map(c => getSystemPhase(c));
  if (phases.every(p => p === 'live')) return 'live';
  if (phases.some(p => p === 'live')) return 'mixed';
  if (phases.some(p => p === 'paper-ready')) return 'paper-ready';
  return 'paper-collecting';
}

// ---------------------------------------------------------------------------
// Individual checks
// ---------------------------------------------------------------------------

function checkPairLinkage(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 24 * 3600;

  const row = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE pair_id = 0 AND route_type != 'triangular' AND timestamp >= ?
  `).get(since) as { count: number };

  if (row.count > 0) {
    return { name: 'Pair linkage', severity: 'FAIL', detail: `${row.count} orphaned trades (pair_id=0) in 24h`, section: 'infrastructure' };
  }
  return { name: 'Pair linkage', severity: 'PASS', detail: '0 orphaned trades', section: 'infrastructure' };
}

function checkPipelineThroughput(): AuditCheck {
  const details: string[] = [];
  const issues: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) {
      issues.push(`${chain}: no health data`);
      continue;
    }

    const detected = health.routeStats?.detected ?? 0;
    const accepted = health.routeStats?.accepted ?? 0;

    details.push(`${chain}: ${detected} scanned, ${accepted} accepted`);
  }

  if (issues.length > 0) {
    return { name: 'Route throughput', severity: 'WARN', detail: [...issues, ...details].join(' · '), section: 'pipeline' };
  }
  return { name: 'Route throughput', severity: 'PASS', detail: details.join(' · '), section: 'pipeline' };
}

function checkSimulationCoverage(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 24 * 3600;

  // Count paper_reverted trades (simulation ran but reverted) — this is the sim failure rate
  const revertedRow = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status = 'paper_reverted' AND timestamp >= ?
  `).get(since) as { count: number };

  // Count paper trades with block_number=0 — these never got simulated at all
  // Note: actual_pnl is always 0 for paper (zero-trust), so we rely on block_number as the unsimulated indicator
  const unsimRow = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status = 'paper' AND block_number = 0 AND timestamp >= ?
  `).get(since) as { count: number };

  const totalPaperRow = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status IN ('paper', 'paper_reverted') AND timestamp >= ?
  `).get(since) as { count: number };

  const totalPaper = totalPaperRow.count || 1;
  const revertRate = ((revertedRow.count / totalPaper) * 100).toFixed(0);

  if (unsimRow.count > 0) {
    return { name: 'Simulation coverage', severity: 'FAIL', detail: `${unsimRow.count} unsimulated paper trades · ${revertedRow.count} reverted (${revertRate}%)`, section: 'pipeline' };
  }
  if (revertedRow.count > 0 && Number(revertRate) > 95) {
    return { name: 'Simulation coverage', severity: 'WARN', detail: `${revertRate}% sim revert rate (${revertedRow.count}/${totalPaper}) — may indicate systematic issue`, section: 'pipeline' };
  }
  if (revertedRow.count > 0) {
    return { name: 'Simulation coverage', severity: 'PASS', detail: `${revertRate}% sim revert rate (${revertedRow.count}/${totalPaper})`, section: 'pipeline' };
  }
  return { name: 'Simulation coverage', severity: 'PASS', detail: 'All simulations passing', section: 'pipeline' };
}

function checkScannerUptime(): AuditCheck {
  const heartbeats = getHeartbeats();
  const now = Math.floor(Date.now() / 1000);
  const issues: string[] = [];
  const details: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const hb = heartbeats.find(h => h.chain === chain);
    if (!hb) {
      issues.push(`${chain}: no heartbeat`);
      continue;
    }
    const age = now - hb.timestamp;
    if (age > 300) {
      issues.push(`${chain}: ${Math.floor(age / 60)}m stale`);
    } else {
      details.push(`${chain}: ${age}s ago`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Scanner uptime', severity: 'FAIL', detail: issues.join(', '), section: 'infrastructure' };
  }
  return { name: 'Scanner uptime', severity: 'PASS', detail: details.join(' · '), section: 'infrastructure' };
}

function checkPriceFeedHealth(): AuditCheck {
  const issues: string[] = [];
  const details: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) {
      issues.push(`${chain}: no health data`);
      continue;
    }
    if (health.price === null) {
      issues.push(`${chain}: no price feed`);
    } else if (!health.price.healthy) {
      issues.push(`${chain}: unhealthy (${health.price.source})`);
    } else {
      const freshness = health.websocket?.freshnessMs != null ? ` ${health.websocket.freshnessMs}ms` : '';
      details.push(`${chain}: ${health.price.source} OK${freshness}`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Price feeds', severity: 'FAIL', detail: issues.join(', '), section: 'pipeline' };
  }
  return { name: 'Price feeds', severity: 'PASS', detail: details.join(' · '), section: 'pipeline' };
}

function checkWebSocketHealth(): AuditCheck {
  const issues: string[] = [];
  const details: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const chainConfig = getChainConfig(chain);
    if (!chainConfig.supportsSubscriptions) {
      details.push(`${chain}: HTTP poll (no WS)`);
      continue;
    }
    const health = parseScannerHealth(chain);
    if (!health) {
      issues.push(`${chain}: no data`);
      continue;
    }
    if (!health.websocket?.connected) {
      issues.push(`${chain}: disconnected`);
    } else if (health.websocket.watchedPools === 0) {
      issues.push(`${chain}: 0 pools watched`);
    } else {
      details.push(`${chain}: ${health.websocket.watchedPools} pools`);
    }
  }

  if (issues.length > 0) {
    return { name: 'WebSocket health', severity: 'FAIL', detail: issues.join(', '), section: 'infrastructure' };
  }
  return { name: 'WebSocket health', severity: 'PASS', detail: details.join(' · '), section: 'infrastructure' };
}

function checkDbWriteHealth(): AuditCheck {
  const issues: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;
    if (!health.dbWrite?.healthy) {
      issues.push(`${chain}: ${health.dbWrite?.lastError ?? 'unhealthy'}`);
    }
  }

  if (issues.length > 0) {
    return { name: 'DB writes', severity: 'FAIL', detail: issues.join(', '), section: 'infrastructure' };
  }
  return { name: 'DB writes', severity: 'PASS', detail: 'All chains healthy', section: 'infrastructure' };
}

function checkRpcHealth(): AuditCheck {
  const issues: string[] = [];
  const details: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;
    if (!health.rpc?.healthy) {
      issues.push(`${chain}: using fallback`);
    } else {
      const lat = health.rpc.lastLatencyMs != null ? `${health.rpc.lastLatencyMs}ms` : '?';
      details.push(`${chain}: ${lat}`);
    }
  }

  if (issues.length > 0) {
    return { name: 'RPC health', severity: 'WARN', detail: issues.join(', '), section: 'infrastructure' };
  }
  return { name: 'RPC health', severity: 'PASS', detail: details.join(' · '), section: 'infrastructure' };
}

function checkPipelineLatency(): AuditCheck {
  const details: string[] = [];
  const warns: string[] = [];
  const fails: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) {
      warns.push(`${chain}: no health data`);
      continue;
    }

    const freshnessMs = health.websocket?.freshnessMs;
    if (freshnessMs == null) {
      details.push(`${chain}: N/A (HTTP poll)`);
      continue;
    }

    // Per-chain thresholds from ChainConfig — calibrated to actual chain Chainlink heartbeat
    const chainConfig = getChainConfig(chain);
    const warnMs = chainConfig.pipelineLatencyWarnMs ?? 500;
    const failMs = chainConfig.pipelineLatencyFailMs ?? 2000;

    if (freshnessMs > failMs) {
      fails.push(`${chain}: ${freshnessMs}ms (>${failMs}ms)`);
    } else if (freshnessMs > warnMs) {
      warns.push(`${chain}: ${freshnessMs}ms (>${warnMs}ms)`);
    } else {
      details.push(`${chain}: ${freshnessMs}ms`);
    }
  }

  if (fails.length > 0) {
    return { name: 'Pipeline latency', severity: 'FAIL', detail: [...fails, ...warns, ...details].join(' · '), section: 'pipeline' };
  }
  if (warns.length > 0) {
    return { name: 'Pipeline latency', severity: 'WARN', detail: [...warns, ...details].join(' · '), section: 'pipeline' };
  }
  return { name: 'Pipeline latency', severity: 'PASS', detail: details.join(' · '), section: 'pipeline' };
}

function checkRejectionDistribution(): AuditCheck {
  const allReasons: Record<string, number> = {};

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health?.routeStats?.rejectionReasons) continue;
    for (const [reason, count] of Object.entries(health.routeStats.rejectionReasons)) {
      allReasons[reason] = (allReasons[reason] || 0) + (count as number);
    }
  }

  const total = Object.values(allReasons).reduce((s, c) => s + c, 0);
  if (total === 0) {
    return { name: 'Rejection distribution', severity: 'PASS', detail: 'No rejections in window', section: 'pipeline' };
  }

  const sorted = Object.entries(allReasons).sort(([, a], [, b]) => b - a);
  const topReason = sorted[0];
  const topPct = (topReason[1] / total) * 100;

  if (topPct > 90) {
    return { name: 'Rejection distribution', severity: 'WARN', detail: `${topReason[0]} is ${topPct.toFixed(0)}% of all rejections (systematic issue)`, section: 'pipeline' };
  }

  const summary = sorted.slice(0, 3).map(([r, c]) => `${r}: ${c}`).join(', ');
  return { name: 'Rejection distribution', severity: 'PASS', detail: summary, section: 'pipeline' };
}

function checkDataAccumulation(): AuditCheck {
  const db = getDb();
  const details: string[] = [];
  const issues: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const phase = getSystemPhase(chain);
    const pairs = getActivePairs(chain);
    if (pairs.length === 0) continue;

    if (phase === 'live') {
      // In live phase, check that active pairs are actually accumulating reps
      const stuck = db.prepare(`
        SELECT COUNT(*) as count FROM pairs
        WHERE chain = ? AND status IN ('paper', 'live', 'optimized') AND total_reps = 0
      `).get(chain) as { count: number };

      if (stuck.count > 0) {
        issues.push(`${chain}: ${stuck.count} pairs with 0 reps`);
      } else {
        details.push(`${chain}: pairs accumulating`);
      }
    } else {
      // paper-collecting or paper-ready: reps = 0 is expected — just report accumulation state
      const health = parseScannerHealth(chain);
      const detected = health?.routeStats?.detected ?? 0;
      details.push(`${chain}: ${detected} routes evaluated`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Data accumulation', severity: 'WARN', detail: issues.join(' · '), section: 'progress' };
  }
  return { name: 'Data accumulation', severity: 'PASS', detail: details.join(' · ') || 'Pairs building history', section: 'progress' };
}

function checkPerformanceByPhase(): AuditCheck {
  const db = getDb();
  const details: string[] = [];
  let worstSeverity: Severity = 'PASS';

  for (const chain of EXPECTED_CHAINS) {
    const phase = getSystemPhase(chain);

    if (phase === 'paper-collecting') {
      // Pre-graduation: show count toward gate — this metric drives the go-live decision
      const paperRow = db.prepare(
        "SELECT COUNT(*) as count FROM trades WHERE chain = ? AND status IN ('paper', 'paper_reverted')"
      ).get(chain) as { count: number };
      const count = paperRow.count;
      const pct = Math.min(100, Math.floor((count / PAPER_GRADUATION_THRESHOLD) * 100));
      details.push(`${chain}: ${count}/${PAPER_GRADUATION_THRESHOLD} paper (${pct}%)`);
      if (worstSeverity === 'PASS') worstSeverity = 'INFO';

    } else if (phase === 'paper-ready') {
      // Ready to graduate: show paper stats that drive the go-live confidence
      const statsRow = db.prepare(`
        SELECT COUNT(*) as total,
          SUM(CASE WHEN simulated_executable_pnl > 0 THEN 1 ELSE 0 END) as wins,
          ROUND(AVG(CASE WHEN simulated_executable_pnl > 0 THEN simulated_executable_pnl ELSE NULL END), 4) as avg_win
        FROM trades WHERE chain = ? AND status IN ('paper', 'paper_reverted')
      `).get(chain) as { total: number; wins: number; avg_win: number | null };
      const winRate = statsRow.total > 0 ? ((statsRow.wins / statsRow.total) * 100).toFixed(1) : '0';
      details.push(`${chain}: READY — ${statsRow.total} paper, ${winRate}% win rate`);
      if (worstSeverity === 'PASS') worstSeverity = 'INFO';

    } else {
      // LIVE: show what matters — win/loss/revert since go-live, net profit
      const liveRow = db.prepare(`
        SELECT COUNT(*) as total,
          SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as wins,
          SUM(CASE WHEN status = 'reverted' THEN 1 ELSE 0 END) as reverts,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as fails,
          ROUND(SUM(actual_pnl - gas_cost - flash_fee), 4) as net_pnl
        FROM trades WHERE chain = ? AND status IN ('success', 'reverted', 'failed')
      `).get(chain) as { total: number; wins: number; reverts: number; fails: number; net_pnl: number | null };

      if (liveRow.total === 0) {
        details.push(`${chain}: LIVE — 0 trades (awaiting first execution)`);
        if (worstSeverity === 'PASS') worstSeverity = 'INFO';
      } else {
        const net = liveRow.net_pnl ?? 0;
        const winRate = ((liveRow.wins / liveRow.total) * 100).toFixed(1);
        details.push(`${chain}: ${liveRow.wins}W/${liveRow.total - liveRow.wins - liveRow.reverts}L/${liveRow.reverts}R ${winRate}% $${net.toFixed(2)} net`);
        // If live and losing money or high revert rate, that's a real signal
        if (net < 0 && liveRow.total >= 5) worstSeverity = 'WARN';
        if (liveRow.reverts > liveRow.total * 0.5 && liveRow.total >= 5) worstSeverity = 'WARN';
      }
    }
  }

  return {
    name: 'Performance',
    severity: worstSeverity,
    detail: details.join(' · '),
    section: 'progress'
  };
}

function checkStaleScanners(): AuditCheck {
  const issues: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;
    if (health.blockStale) {
      issues.push(chain);
    }
  }

  if (issues.length > 0) {
    return { name: 'Stale scanners', severity: 'FAIL', detail: `Block feed stale on: ${issues.join(', ')}`, section: 'infrastructure' };
  }
  return { name: 'Stale scanners', severity: 'PASS', detail: 'All block feeds live', section: 'infrastructure' };
}

function checkPoolAvailability(): AuditCheck {
  const issues: string[] = [];
  const warnings: string[] = [];
  const details: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    const pairs = getActivePairs(chain);
    const chainConfig = getChainConfig(chain);

    if (!health) {
      if (pairs.length > 0) {
        issues.push(`${chain}: ${pairs.length} pairs but no scanner health`);
      }
      continue;
    }

    // HTTP-polling chains don't use websocket pool watching — use heartbeat poolsCount instead
    if (!chainConfig.supportsSubscriptions) {
      const heartbeats = getHeartbeats();
      const hb = heartbeats.find(h => h.chain === chain);
      const poolsCount = hb?.poolsCount ?? 0;
      if (poolsCount === 0 && pairs.length > 0) {
        warnings.push(`${chain}: 0 pools polled (${pairs.length} pairs configured, HTTP mode — may be starting)`);
      } else if (poolsCount > 0) {
        details.push(`${chain}: ${poolsCount} pools polled (${pairs.length} pairs)`);
      }
      continue;
    }

    const pools = health.websocket?.watchedPools ?? 0;
    if (pools === 0 && pairs.length > 0) {
      issues.push(`${chain}: 0 pools watched (${pairs.length} pairs configured)`);
    } else if (pools === 0 && pairs.length === 0) {
      issues.push(`${chain}: no pairs seeded, 0 pools`);
    } else {
      details.push(`${chain}: ${pools} pools`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Pool availability', severity: 'FAIL', detail: [...issues, ...warnings].join(', '), section: 'infrastructure' };
  }
  if (warnings.length > 0) {
    return { name: 'Pool availability', severity: 'WARN', detail: [...warnings, ...details].join(', '), section: 'infrastructure' };
  }
  return { name: 'Pool availability', severity: 'PASS', detail: details.join(' · '), section: 'infrastructure' };
}

// ---------------------------------------------------------------------------
// Run all checks
// ---------------------------------------------------------------------------

export function runDataAudit(): AuditReport {
  const checks: AuditCheck[] = [
    // Pipeline
    checkPipelineLatency(),
    checkPipelineThroughput(),
    checkPriceFeedHealth(),
    checkRejectionDistribution(),
    checkSimulationCoverage(),
    // Progress
    checkPerformanceByPhase(),
    checkDataAccumulation(),
    // Infrastructure
    checkScannerUptime(),
    checkWebSocketHealth(),
    checkDbWriteHealth(),
    checkRpcHealth(),
    checkPoolAvailability(),
    checkStaleScanners(),
    checkPairLinkage(),
  ];

  return {
    timestamp: Date.now(),
    checks,
    passCount: checks.filter(c => c.severity === 'PASS').length,
    warnCount: checks.filter(c => c.severity === 'WARN').length,
    failCount: checks.filter(c => c.severity === 'FAIL').length,
    infoCount: checks.filter(c => c.severity === 'INFO').length,
    phase: getOverallPhase(),
  };
}

// ---------------------------------------------------------------------------
// Format and send
// ---------------------------------------------------------------------------

function severityIcon(s: Severity): string {
  switch (s) {
    case 'PASS': return '\u2705';       // ✅
    case 'WARN': return '\u26A0\uFE0F'; // ⚠️
    case 'FAIL': return '\uD83D\uDD34'; // 🔴
    case 'INFO': return '\uD83D\uDD35'; // 🔵
  }
}

export function formatAuditReport(report: AuditReport): string {
  const now = new Date();
  const timeStr = now.toISOString().slice(11, 16) + ' UTC';

  let msg = `📊 AUDIT · Production Health\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
  msg += `Phase: ${report.phase}\n\n`;

  const sections: Array<{ key: AuditCheck['section']; label: string }> = [
    { key: 'pipeline', label: '⚡ Pipeline' },
    { key: 'progress', label: '📈 Progress' },
    { key: 'infrastructure', label: '🛡 Infrastructure' },
  ];

  for (const { key, label } of sections) {
    const sectionChecks = report.checks.filter(c => c.section === key);
    if (sectionChecks.length === 0) continue;

    msg += `${label}\n`;
    for (const check of sectionChecks) {
      const icon = severityIcon(check.severity);
      const nameCol = check.name.padEnd(22);
      msg += `  ${icon} ${nameCol} ${check.detail}\n`;
    }
    msg += '\n';
  }

  msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
  msg += `  ✅ ${report.passCount} · 🔵 ${report.infoCount} · ⚠️ ${report.warnCount} · 🔴 ${report.failCount}`;
  msg += `  · ${timeStr}`;

  return msg;
}

export function sendAuditReport(): void {
  try {
    const report = runDataAudit();
    const message = formatAuditReport(report);
    sendTelegramMessage(message);
    log.info({ pass: report.passCount, warn: report.warnCount, fail: report.failCount, info: report.infoCount, phase: report.phase }, 'Data audit report sent');
  } catch (error) {
    log.error({ err: error instanceof Error ? error.message : error }, 'Failed to send data audit report');
  }
}
