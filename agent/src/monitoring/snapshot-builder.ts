// agent/src/monitoring/snapshot-builder.ts
//
// Aggregated daily snapshot of system stats → data/snapshots/YYYY-MM-DD.json.
// Written on every 30-min audit cycle (idempotent overwrite).
// Git-pushed once per day to avoid 48x/day commit noise.

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { getDb, getSystemState, setSystemState, getActiveChainNames } from 'neroflash-shared';
import logger from '../logger';

const log = logger.child({ component: 'snapshot-builder' });

const REPO_ROOT = process.cwd();
const SNAPSHOTS_DIR = path.join(REPO_ROOT, 'data/snapshots');

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

// --- Node 0.2: V1 Milestone Metrics ---
function computeV1MilestoneMetrics(db: ReturnType<typeof getDb>, cutoff24h: number): {
  quotedToSimPassRate: number | null;
  simToSubmitRate: number | null;
  realizedNetDaily: number;
  revertReasonDistribution: unknown[];
  staleRejectionRate: number | null;
  sizeBandEv: unknown[];
} {
  // 1. quotedToSimPassRate: paper / (paper + paper_reverted)
  const simRow = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
      SUM(CASE WHEN status IN ('paper', 'paper_reverted') THEN 1 ELSE 0 END) as simTotal
    FROM trades WHERE timestamp >= ? AND status IN ('paper', 'paper_reverted')
  `).get(cutoff24h) as { simPass: number; simTotal: number };

  const quotedToSimPassRate = simRow.simTotal > 0
    ? Math.round((simRow.simPass / simRow.simTotal) * 10000) / 10000
    : null;

  // 2. simToSubmitRate: live_attempts / (paper_pass + live_attempts)
  const submitRow = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as paperPass,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END) as liveAttempts
    FROM trades WHERE timestamp >= ?
  `).get(cutoff24h) as { paperPass: number; liveAttempts: number };

  const submitDenom = (submitRow.paperPass ?? 0) + (submitRow.liveAttempts ?? 0);
  const simToSubmitRate = submitDenom > 0
    ? Math.round(((submitRow.liveAttempts ?? 0) / submitDenom) * 10000) / 10000
    : null;

  // 3. realizedNetDaily: SUM(realized_pnl - gas costs - flash fees) from live trades only.
  // Prefers split provenance fields when available, falls back to legacy fields.
  const pnlRow = db.prepare(`
    SELECT ROUND(COALESCE(SUM(
      realized_pnl
      - COALESCE(gas_cost_realized, gas_cost)
      - COALESCE(flash_fee_realized, flash_fee)
    ), 0), 6) as realizedNet,
    SUM(CASE WHEN status = 'success' AND realized_pnl IS NULL THEN 1 ELSE 0 END) as missingRealizedPnl
    FROM trades
    WHERE timestamp >= ? AND status IN ('success', 'reverted', 'failed')
  `).get(cutoff24h) as { realizedNet: number; missingRealizedPnl: number };

  if (pnlRow.missingRealizedPnl > 0) {
    logger.error({ missingRealizedPnl: pnlRow.missingRealizedPnl }, 'ZERO-TRUST ALERT: live success trades with NULL realized_pnl detected — data integrity gap');
  }

  const realizedNetDaily = pnlRow.realizedNet ?? 0;

  // 4. revertReasonDistribution: breakdown of failure reasons for failed/reverted trades
  let revertReasonDistribution: unknown[] = [];
  try {
    const rows = db.prepare(`
      SELECT revert_reason_code as code, COUNT(*) as count
      FROM trades
      WHERE timestamp >= ? AND status IN ('paper_reverted', 'reverted', 'failed') AND revert_reason_code IS NOT NULL
      GROUP BY revert_reason_code
      ORDER BY count DESC
    `).all(cutoff24h);
    revertReasonDistribution = rows;
  } catch {
    revertReasonDistribution = [];
  }

  // 5. staleRejectionRate: route_decisions with stale_price rejection / total decisions
  const staleRow = db.prepare(`
    SELECT
      SUM(CASE WHEN rejection_reasons_json LIKE '%stale_price%' THEN 1 ELSE 0 END) as staleCount,
      COUNT(*) as total
    FROM route_decisions WHERE timestamp >= ?
  `).get(cutoff24h) as { staleCount: number; total: number };

  const staleRejectionRate = staleRow.total > 0
    ? Math.round(((staleRow.staleCount ?? 0) / staleRow.total) * 10000) / 10000
    : null;

  // 6. sizeBandEv: placeholder — depends on Node 3.2 (size ladder)
  const sizeBandEv: unknown[] = [];

  return {
    quotedToSimPassRate,
    simToSubmitRate,
    realizedNetDaily,
    revertReasonDistribution,
    staleRejectionRate,
    sizeBandEv,
  };
}

export function runSnapshotExport(): void {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const w24h = 86400;
  const chains = getActiveChainNames();
  const dateKey = todayUtc();

  // --- All-time totals ---
  const allTime = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
      SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simReverted,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as liveWins,
      SUM(CASE WHEN status IN ('reverted','failed') THEN 1 ELSE 0 END) as liveFail,
      ROUND(AVG(expected_pnl), 4) as avgExpectedPnl,
      ROUND(AVG(CASE WHEN status IN ('success','reverted','failed') AND actual_pnl != 0 THEN actual_pnl END), 4) as avgActualPnl,
      ROUND(SUM(gas_cost), 4) as totalGasCost,
      ROUND(SUM(flash_fee), 4) as totalFlashFee
    FROM trades
  `).get() as Record<string, number>;

  // --- 24h window ---
  const last24h = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
      SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simReverted,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as liveWins,
      ROUND(AVG(expected_pnl), 4) as avgExpectedPnl,
      ROUND(
        CAST(SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) AS REAL)
        / NULLIF(COUNT(*), 0),
        4
      ) as simRevertRate
    FROM trades WHERE timestamp >= ?
  `).get(now - w24h) as Record<string, number>;

  // --- Per-chain breakdown (24h) ---
  const perChain: Record<string, unknown> = {};
  for (const chain of chains) {
    perChain[chain] = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'paper' THEN 1 ELSE 0 END) as simPass,
        SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as simReverted,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as liveWins,
        ROUND(AVG(expected_pnl), 4) as avgExpectedPnl,
        ROUND(AVG(gas_cost), 6) as avgGasCost
      FROM trades WHERE chain = ? AND timestamp >= ?
    `).get(chain, now - w24h);
  }

  // --- Route type breakdown (24h) ---
  const byRouteType = db.prepare(`
    SELECT
      route_type as routeType,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN 1
               WHEN status = 'success' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
      ROUND(AVG(expected_pnl), 4) as avgExpectedPnl
    FROM trades WHERE timestamp >= ?
    GROUP BY route_type ORDER BY total DESC
  `).all(now - w24h) as Record<string, unknown>[];

  // --- Top revert fingerprints (24h) ---
  const topRevertFingerprints = db.prepare(`
    SELECT fingerprint, COUNT(*) as count
    FROM trades
    WHERE status = 'paper_reverted' AND timestamp >= ? AND fingerprint != ''
    GROUP BY fingerprint ORDER BY count DESC LIMIT 10
  `).all(now - w24h) as Record<string, unknown>[];

  // --- Brain stats (24h) ---
  const brainStats = db.prepare(`
    SELECT
      brain_regime as brainRegime,
      COUNT(*) as total,
      ROUND(AVG(brain_score), 4) as avgScore,
      SUM(CASE WHEN brain_decision = 'execute' THEN 1 ELSE 0 END) as execDecisions,
      SUM(CASE WHEN brain_decision = 'skip' THEN 1 ELSE 0 END) as skipDecisions
    FROM trades
    WHERE timestamp >= ? AND brain_regime IS NOT NULL AND brain_regime != ''
    GROUP BY brain_regime ORDER BY total DESC
  `).all(now - w24h) as Record<string, unknown>[];

  // --- Pipeline latency (24h) — detection + execution combined ---
  const pipelineLatency = db.prepare(`
    SELECT
      ROUND(AVG(detection_ms + execution_ms), 2) as avgMs,
      ROUND(MIN(detection_ms + execution_ms), 2) as minMs,
      ROUND(MAX(detection_ms + execution_ms), 2) as maxMs,
      COUNT(*) as sampleCount
    FROM trades WHERE timestamp >= ?
  `).get(now - w24h) as Record<string, number>;

  // Approximate p50/p95 via ordered subquery (SQLite has no PERCENTILE_CONT)
  const latencyRows = db.prepare(`
    SELECT (detection_ms + execution_ms) as totalMs
    FROM trades WHERE timestamp >= ? ORDER BY totalMs
  `).all(now - w24h) as Array<{ totalMs: number }>;

  let p50 = 0, p95 = 0;
  if (latencyRows.length > 0) {
    p50 = latencyRows[Math.floor(latencyRows.length * 0.50)]?.totalMs ?? 0;
    p95 = latencyRows[Math.floor(latencyRows.length * 0.95)]?.totalMs ?? 0;
  }

  // --- 7d P&L trajectory ---
  const pnlTrajectory7d = [];
  for (let i = 0; i < 7; i++) {
    const end = now - i * 86400;
    const start = end - 86400;
    const row = db.prepare(`
      SELECT
        ROUND(COALESCE(SUM(actual_pnl - gas_cost - flash_fee), 0), 4) as netPnl,
        COUNT(*) as trades
      FROM trades WHERE timestamp >= ? AND timestamp < ?
        AND status IN ('success', 'reverted', 'failed')
    `).get(start, end) as { netPnl: number; trades: number };
    pnlTrajectory7d.push({
      date: new Date(end * 1000).toISOString().slice(0, 10),
      netPnl: row.netPnl,
      trades: row.trades,
    });
  }

  const v1MilestoneMetrics = computeV1MilestoneMetrics(db, now - w24h);

  const snapshot = {
    generatedAt: new Date().toISOString(),
    date: dateKey,
    allTime,
    last24h,
    perChain,
    byRouteType,
    topRevertFingerprints,
    brainStats,
    pipelineLatency: { ...pipelineLatency, p50Ms: p50, p95Ms: p95 },
    pnlTrajectory7d,
    v1MilestoneMetrics,
  };

  ensureDir(SNAPSHOTS_DIR);
  const filePath = path.join(SNAPSHOTS_DIR, `${dateKey}.json`);
  fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2), 'utf-8');
  log.info({ date: dateKey, allTimeTotal: allTime.total }, 'Snapshot written');

  // Git-push once per day only — avoid 48x/day commit noise
  const lastPushed = getSystemState('snapshot_export_last_pushed_date');
  if (lastPushed === dateKey) {
    log.debug({ date: dateKey }, 'Snapshot already pushed today — skipping git push');
    return;
  }

  try {
    const relFile = path.relative(REPO_ROOT, filePath);
    // Stage first to avoid "unstaged changes" error on git pull --rebase
    execSync(`cd "${REPO_ROOT}" && git add "${relFile}"`, { stdio: 'pipe' });
    const diff = execSync(`cd "${REPO_ROOT}" && git diff --cached --stat`, { stdio: 'pipe' }).toString();
    if (diff.trim()) {
      execSync(`cd "${REPO_ROOT}" && git commit -m "data: snapshot ${dateKey}"`, { stdio: 'pipe' });
      execSync(`cd "${REPO_ROOT}" && git pull --rebase origin main`, { stdio: 'pipe', timeout: 30000 });
      execSync(`cd "${REPO_ROOT}" && git push origin main`, { stdio: 'pipe', timeout: 30000 });
      setSystemState('snapshot_export_last_pushed_date', dateKey);
      log.info({ file: relFile }, 'Snapshot pushed to git');
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : err }, 'Snapshot git push failed — will retry next cycle');
  }
}
