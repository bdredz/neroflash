import { getDb, getActivePairs, getHeartbeats, getChainConfig } from 'neroflash-shared';
import { parseScannerHealth } from './scanner-health-types';
import { sendTelegramMessage } from '../interface/telegram-bot';
import logger from '../logger';

const log = logger.child({ component: 'data-auditor' });

const EXPECTED_CHAINS = ['base', 'arbitrum', 'zksync'] as const;

type Severity = 'PASS' | 'WARN' | 'FAIL';

interface AuditCheck {
  name: string;
  severity: Severity;
  detail: string;
}

export interface AuditReport {
  timestamp: number;
  checks: AuditCheck[];
  passCount: number;
  warnCount: number;
  failCount: number;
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
    return { name: 'Pair linkage', severity: 'FAIL', detail: `${row.count} orphaned trades (pair_id=0) in 24h` };
  }
  return { name: 'Pair linkage', severity: 'PASS', detail: '0 orphaned trades' };
}

function checkTradeRecording(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 24 * 3600;
  const issues: string[] = [];
  const details: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const pairs = getActivePairs(chain);
    if (pairs.length === 0) continue; // no pairs = no expectation of trades

    const row = db.prepare(`
      SELECT COUNT(*) as count FROM trades
      WHERE chain = ? AND timestamp >= ?
    `).get(chain, since) as { count: number };

    if (row.count === 0) {
      issues.push(chain);
    }
    details.push(`${chain}: ${row.count}`);
  }

  if (issues.length > 0) {
    return { name: 'Trade recording', severity: 'FAIL', detail: `No trades on: ${issues.join(', ')}. ${details.join(', ')}` };
  }
  return { name: 'Trade recording', severity: 'PASS', detail: details.join(', ') };
}

function checkSimulationCoverage(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 24 * 3600;

  const row = db.prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status = 'paper' AND actual_pnl = 0 AND block_number = 0 AND timestamp >= ?
  `).get(since) as { count: number };

  if (row.count > 0) {
    return { name: 'Simulation coverage', severity: 'WARN', detail: `${row.count} unvalidated paper trades (no eth_call sim)` };
  }
  return { name: 'Simulation coverage', severity: 'PASS', detail: 'All paper trades simulation-validated' };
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
    return { name: 'Scanner uptime', severity: 'FAIL', detail: issues.join(', ') };
  }
  return { name: 'Scanner uptime', severity: 'PASS', detail: details.join(', ') };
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
      details.push(`${chain}: ${health.price.source} OK`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Price feeds', severity: 'FAIL', detail: issues.join(', ') };
  }
  return { name: 'Price feeds', severity: 'PASS', detail: details.join(', ') };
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
    return { name: 'WebSocket health', severity: 'FAIL', detail: issues.join(', ') };
  }
  return { name: 'WebSocket health', severity: 'PASS', detail: details.join(', ') };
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
    return { name: 'DB writes', severity: 'FAIL', detail: issues.join(', ') };
  }
  return { name: 'DB writes', severity: 'PASS', detail: 'All chains healthy' };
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
    return { name: 'RPC health', severity: 'WARN', detail: issues.join(', ') };
  }
  return { name: 'RPC health', severity: 'PASS', detail: details.join(', ') };
}

function checkDetectionLatency(): AuditCheck {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 24 * 3600;

  const row = db.prepare(`
    SELECT AVG(detection_ms) as avg, MAX(detection_ms) as max, COUNT(*) as count
    FROM trades WHERE timestamp >= ?
  `).get(since) as { avg: number | null; max: number | null; count: number };

  if (row.count === 0) {
    return { name: 'Detection latency', severity: 'WARN', detail: 'No trades to measure' };
  }

  const avg = row.avg || 0;
  const max = row.max || 0;

  if (avg > 500) {
    return { name: 'Detection latency', severity: 'WARN', detail: `Avg: ${avg.toFixed(0)}ms (>500ms), Max: ${max.toFixed(0)}ms` };
  }
  return { name: 'Detection latency', severity: 'PASS', detail: `Avg: ${avg.toFixed(0)}ms, Max: ${max.toFixed(0)}ms` };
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
    return { name: 'Rejection distribution', severity: 'PASS', detail: 'No rejections in window' };
  }

  const sorted = Object.entries(allReasons).sort(([, a], [, b]) => b - a);
  const topReason = sorted[0];
  const topPct = (topReason[1] / total) * 100;

  if (topPct > 90) {
    return { name: 'Rejection distribution', severity: 'WARN', detail: `${topReason[0]} is ${topPct.toFixed(0)}% of all rejections (systematic issue)` };
  }

  const summary = sorted.slice(0, 3).map(([r, c]) => `${r}: ${c}`).join(', ');
  return { name: 'Rejection distribution', severity: 'PASS', detail: summary };
}

function checkKpiFreshness(): AuditCheck {
  const db = getDb();
  const issues: string[] = [];

  const stuck = db.prepare(`
    SELECT id, chain FROM pairs
    WHERE status IN ('paper', 'live', 'optimized') AND total_reps = 0
  `).all() as { id: number; chain: string }[];

  if (stuck.length > 0) {
    const byChain: Record<string, number> = {};
    for (const p of stuck) {
      byChain[p.chain] = (byChain[p.chain] || 0) + 1;
    }
    const detail = Object.entries(byChain).map(([c, n]) => `${c}: ${n}`).join(', ');
    return { name: 'KPI freshness', severity: 'FAIL', detail: `${stuck.length} active pairs with 0 reps (${detail})` };
  }
  return { name: 'KPI freshness', severity: 'PASS', detail: 'All active pairs accumulating reps' };
}

function checkStuckScanners(): AuditCheck {
  const issues: string[] = [];

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;
    if (health.stuckLoop) {
      issues.push(chain);
    }
  }

  if (issues.length > 0) {
    return { name: 'Stuck scanners', severity: 'FAIL', detail: `Stuck loop on: ${issues.join(', ')}` };
  }
  return { name: 'Stuck scanners', severity: 'PASS', detail: 'No stuck loops' };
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
        // Scanner may have just started — WARN instead of FAIL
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
      details.push(`${chain}: ${pools} pools (${pairs.length} pairs)`);
    }
  }

  if (issues.length > 0) {
    return { name: 'Pool availability', severity: 'FAIL', detail: [...issues, ...warnings].join(', ') };
  }
  if (warnings.length > 0) {
    return { name: 'Pool availability', severity: 'WARN', detail: [...warnings, ...details].join(', ') };
  }
  return { name: 'Pool availability', severity: 'PASS', detail: details.join(', ') };
}

// ---------------------------------------------------------------------------
// Run all checks
// ---------------------------------------------------------------------------

export function runDataAudit(): AuditReport {
  const checks: AuditCheck[] = [
    checkPairLinkage(),
    checkTradeRecording(),
    checkSimulationCoverage(),
    checkScannerUptime(),
    checkPriceFeedHealth(),
    checkWebSocketHealth(),
    checkDbWriteHealth(),
    checkRpcHealth(),
    checkDetectionLatency(),
    checkRejectionDistribution(),
    checkKpiFreshness(),
    checkStuckScanners(),
    checkPoolAvailability()
  ];

  return {
    timestamp: Date.now(),
    checks,
    passCount: checks.filter(c => c.severity === 'PASS').length,
    warnCount: checks.filter(c => c.severity === 'WARN').length,
    failCount: checks.filter(c => c.severity === 'FAIL').length
  };
}

// ---------------------------------------------------------------------------
// Format and send
// ---------------------------------------------------------------------------

function severityIcon(s: Severity): string {
  switch (s) {
    case 'PASS': return '\u2705';
    case 'WARN': return '\u26A0\uFE0F';
    case 'FAIL': return '\uD83D\uDD34';
  }
}

export function formatAuditReport(report: AuditReport): string {
  const date = new Date(report.timestamp);
  const estTime = date.toLocaleString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: true });
  const estDate = date.toLocaleDateString('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

  let msg = `\uD83D\uDD0D *Data Quality Audit*\n${estDate} ${estTime} EST\n\n`;

  for (const check of report.checks) {
    msg += `${severityIcon(check.severity)} *${check.name}* — ${check.detail}\n`;
  }

  msg += `\n*Result: PASS: ${report.passCount} | WARN: ${report.warnCount} | FAIL: ${report.failCount}*\n`;

  const actionItems = report.checks.filter(c => c.severity !== 'PASS');
  if (actionItems.length > 0) {
    msg += '\n\u26A1 *Action needed:*\n';
    for (const item of actionItems) {
      msg += `- ${item.name}: ${item.detail}\n`;
    }
  }

  return msg;
}

export function sendAuditReport(): void {
  try {
    const report = runDataAudit();
    const message = formatAuditReport(report);
    sendTelegramMessage(message);
    log.info({ pass: report.passCount, warn: report.warnCount, fail: report.failCount }, 'Data audit report sent');
  } catch (error) {
    log.error({ err: error instanceof Error ? error.message : error }, 'Failed to send data audit report');
  }
}
