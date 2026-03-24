import { getDb } from 'neroflash-shared';

export interface V1QuarantineCheck {
  routeFamily: string;
  chain: string;
  shouldQuarantine: boolean;
  reason?: string;
  metrics: {
    simPassRate: number;
    realizedEv: number;
    staleRejectRate: number;
    unknownRevertRate: number;
    sampleSize: number;
  };
}

// V1 quarantine thresholds
const MIN_SAMPLE_SIZE = 20;
const SIM_PASS_RATE_FLOOR = 0.05;        // Below 5% sim pass rate → quarantine
const REALIZED_EV_FLOOR = -2.0;          // Negative $2 EV → quarantine
const STALE_REJECT_RATE_CEILING = 0.50;  // Above 50% stale rejections → quarantine
const UNKNOWN_REVERT_RATE_CEILING = 0.30; // Above 30% unknown reverts → quarantine

/**
 * Evaluates whether a route family should be quarantined based on V1 zero-trust criteria.
 * Queries the last 24h of trade data for the route family.
 */
export function evaluateRouteFamily(chain: string, routeFamily: string): V1QuarantineCheck {
  const db = getDb();
  const cutoff24h = Math.floor(Date.now() / 1000) - 86400;

  // Get trade stats for this route family
  const stats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status IN ('paper', 'success') THEN 1 ELSE 0 END) as passes,
      SUM(CASE WHEN status IN ('paper_reverted', 'reverted', 'failed') THEN 1 ELSE 0 END) as failures,
      AVG(CASE WHEN status IN ('success') THEN COALESCE(realized_pnl, actual_pnl) ELSE NULL END) as avg_realized_pnl,
      SUM(CASE WHEN revert_reason_code = 'Unknown' OR revert_reason_code = 'UnknownSelector' THEN 1 ELSE 0 END) as unknown_reverts
    FROM trades
    WHERE chain = ? AND fingerprint LIKE ? AND timestamp >= ?
  `).get(chain, `${routeFamily}%`, cutoff24h) as {
    total: number;
    passes: number;
    failures: number;
    avg_realized_pnl: number | null;
    unknown_reverts: number;
  } | undefined;

  if (!stats || stats.total < MIN_SAMPLE_SIZE) {
    return {
      routeFamily,
      chain,
      shouldQuarantine: false,
      metrics: {
        simPassRate: 0,
        realizedEv: 0,
        staleRejectRate: 0,
        unknownRevertRate: 0,
        sampleSize: stats?.total ?? 0,
      },
    };
  }

  // Get stale rejection count from route_decisions
  const staleStats = db.prepare(`
    SELECT
      COUNT(*) as total_decisions,
      SUM(CASE WHEN rejection_reasons_json LIKE '%stale%' THEN 1 ELSE 0 END) as stale_rejections
    FROM route_decisions
    WHERE chain = ? AND route_family = ? AND timestamp >= ?
  `).get(chain, routeFamily, cutoff24h) as {
    total_decisions: number;
    stale_rejections: number;
  } | undefined;

  const simPassRate = stats.total > 0 ? stats.passes / stats.total : 0;
  const realizedEv = stats.avg_realized_pnl ?? 0;
  const staleRejectRate = staleStats && staleStats.total_decisions > 0
    ? staleStats.stale_rejections / staleStats.total_decisions
    : 0;
  const unknownRevertRate = stats.failures > 0
    ? stats.unknown_reverts / stats.failures
    : 0;

  const metrics = {
    simPassRate,
    realizedEv,
    staleRejectRate,
    unknownRevertRate,
    sampleSize: stats.total,
  };

  // Check quarantine conditions
  if (simPassRate < SIM_PASS_RATE_FLOOR) {
    return { routeFamily, chain, shouldQuarantine: true, reason: `sim_pass_rate_${(simPassRate * 100).toFixed(1)}pct`, metrics };
  }
  if (realizedEv < REALIZED_EV_FLOOR) {
    return { routeFamily, chain, shouldQuarantine: true, reason: `negative_ev_${realizedEv.toFixed(2)}`, metrics };
  }
  if (staleRejectRate > STALE_REJECT_RATE_CEILING) {
    return { routeFamily, chain, shouldQuarantine: true, reason: `stale_rate_${(staleRejectRate * 100).toFixed(1)}pct`, metrics };
  }
  if (unknownRevertRate > UNKNOWN_REVERT_RATE_CEILING) {
    return { routeFamily, chain, shouldQuarantine: true, reason: `unknown_reverts_${(unknownRevertRate * 100).toFixed(1)}pct`, metrics };
  }

  return { routeFamily, chain, shouldQuarantine: false, metrics };
}

/**
 * Apply quarantine to a route family in the fingerprint_stats table.
 * Sets quarantine for 1 hour — brain will re-evaluate on next cycle.
 */
export function applyQuarantine(chain: string, routeFamily: string, reason: string): void {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const quarantineUntil = now + 3600; // 1 hour

  db.prepare(`
    UPDATE fingerprint_stats
    SET quarantine_status = 'quarantined',
        quarantine_reason = ?,
        quarantine_until = ?,
        updated_at = ?
    WHERE chain = ? AND route_family = ?
  `).run(`v1_zero_trust: ${reason}`, quarantineUntil, now, chain, routeFamily);
}
