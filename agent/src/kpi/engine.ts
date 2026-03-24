import {
  getDb,
  type PairKPIs,
  type ChainKPIs,
  type SystemKPIs,
  getActivePairs,
  getSystemState,
  setSystemState,
  updatePairKPIs,
} from 'neroflash-shared';

interface BrainHealthState {
  chain: string;
  mode: 'shadow' | 'paper' | 'live';
  policyVersion: string;
  lastReviewAt: number;
  regime: string;
  degraded: boolean;
  activeQuarantines: number;
  routeDecisions24h: number;
  reviewIntervalMs: number;
  lastError?: string;
}

interface BrainReviewState {
  chain: string;
  reviewedAt: number;
  regime: string;
  activeQuarantines: number;
  newlyQuarantined: string[];
  recoveredFingerprints: string[];
  degradedRouteFamilies: string[];
  hotFingerprints: string[];
}

export interface BrainKPIs {
  chain: string;
  decisions24h: number;
  acceptRate24h: number;
  paperAcceptRate24h: number;
  liveAcceptRate24h: number;
  rejectRate24h: number;
  quarantineRate24h: number;
  explorationRate24h: number;
  avgScore24h: number;
  avgConfidence24h: number;
  avgDrift24h: number;
  activeQuarantines: number;
  topFingerprint?: string;
  topFingerprintPnl24h: number;
  degradedRouteFamilies: string[];
  policyVersion?: string;
  mode?: string;
  regime?: string;
  lastReviewAt?: number;
}

export function calculatePairKPIs(pairId: number): PairKPIs {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const fortyEightHoursAgo = now - 48 * 3600;

  // 48h stats
  const stats48h = db.prepare(`
    SELECT
      COUNT(*) as attempts,
      SUM(CASE WHEN status = 'success' AND actual_pnl > 0 THEN 1 WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN status = 'success' AND actual_pnl > 0 THEN actual_pnl WHEN status = 'paper' AND simulated_executable_pnl > 0 THEN simulated_executable_pnl ELSE NULL END) as avgProfitPerWin,
      AVG(gas_cost) as avgGasCost
    FROM trades
    WHERE pair_id = ? AND timestamp >= ?
  `).get(pairId, fortyEightHoursAgo) as { attempts: number; wins: number; avgProfitPerWin: number | null; avgGasCost: number | null };

  // Paper trades (status='paper') SHOULD count toward totalReps for pair promotion decisions.
  const allRepsObj = db.prepare(`
    SELECT
      COUNT(*) as totalReps,
      COALESCE(SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN 1 ELSE 0 END), 0) as liveReps
    FROM trades
    WHERE pair_id = ?
  `).get(pairId) as { totalReps: number; liveReps: number };

  const attempts = stats48h.attempts || 0;
  const wins = stats48h.wins || 0;
  const winRate48h = attempts > 0 ? wins / attempts : 0;
  const avgProfitPerWin = stats48h.avgProfitPerWin || 0;
  const avgGasCost = stats48h.avgGasCost || 0;

  // Pair EV: (win_rate*avg_profit)-((1-win_rate)*avg_gas) (48hr)
  const expectedValue48h = (winRate48h * avgProfitPerWin) - ((1 - winRate48h) * avgGasCost);

  const kpis: PairKPIs = {
    pairId,
    winRate48h,
    expectedValue48h,
    avgProfitPerWin,
    avgGasCost,
    totalReps: allRepsObj.totalReps,
    liveReps: allRepsObj.liveReps
  };

  updatePairKPIs(pairId, {
    winRate48h,
    expectedValue48h,
    totalReps: allRepsObj.totalReps,
    liveReps: allRepsObj.liveReps
  });

  return kpis;
}

export function calculateChainKPIs(chain: string): ChainKPIs {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const sevenDaysAgo = now - 7 * 24 * 3600;
  const twentyFourHoursAgo = now - 24 * 3600;

  // 7d stats
  const stats7d = db.prepare(`
    SELECT 
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN status = 'success' THEN actual_pnl ELSE NULL END) as avgProfit
    FROM trades
    WHERE chain = ? AND timestamp >= ? AND status IN ('success', 'reverted', 'failed')
  `).get(chain, sevenDaysAgo) as { wins: number | null; avgProfit: number | null };

  const wins7d = stats7d.wins || 0;
  const avgProfit7d = stats7d.avgProfit || 0;
  const winsPerDay7d = wins7d / 7;
  const performanceScore = winsPerDay7d * avgProfit7d;

  // 24h gas efficiency (gas/profit)
  const stats24h = db.prepare(`
    SELECT 
      SUM(gas_cost) as totalGas,
      SUM(CASE WHEN status = 'success' THEN actual_pnl ELSE 0 END) as totalProfit
    FROM trades
    WHERE chain = ? AND timestamp >= ? AND status IN ('success', 'reverted', 'failed')
  `).get(chain, twentyFourHoursAgo) as { totalGas: number | null; totalProfit: number | null };

  const totalGas = stats24h.totalGas || 0;
  const totalProfit = stats24h.totalProfit || 0;
  const gasEfficiency = totalProfit > 0 ? totalGas / totalProfit : 0;

  return {
    chain,
    winsPerDay7d,
    avgProfit7d,
    performanceScore,
    gasEfficiency
  };
}

export function calculateSystemKPIs(): SystemKPIs {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const twentyFourHoursAgo = now - 24 * 3600;
  const thirtyDaysAgo = now - 30 * 24 * 3600;

  // 24h stats (paper trades are filtered out as they don't affect P&L)
  const stats24h = db.prepare(`
    SELECT 
      SUM(CASE WHEN status = 'success' THEN actual_pnl - flash_fee ELSE 0 END) - SUM(gas_cost) as dailyNetPnl,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as dailyWins
    FROM trades
    WHERE timestamp >= ? AND status IN ('success', 'reverted', 'failed')
  `).get(twentyFourHoursAgo) as { dailyNetPnl: number | null; dailyWins: number | null };

  const dailyNetPnl = stats24h.dailyNetPnl || 0;
  const hourlyThroughput = (stats24h.dailyWins || 0) / 24;

  const activePairsRow = db.prepare(`
    SELECT COUNT(*) as count FROM pairs WHERE status IN ('live', 'optimized')
  `).get() as { count: number };
  const activePairs = activePairsRow.count;

  // conversionRate30d = live+optimized vs discovered
  const conv30d = db.prepare(`
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN status IN ('live', 'optimized') THEN 1 ELSE 0 END) as converted
    FROM pairs
    WHERE created_at >= ?
  `).get(thirtyDaysAgo) as { total: number; converted: number };

  const conversionRate30d = conv30d.total > 0 ? conv30d.converted / conv30d.total : 0;

  // consecutiveNegDays
  // compute daily pnl for the last 5 days
  let consecutiveNegDays = 0;
  for (let i = 1; i <= 5; i++) {
    const end = now - (i - 1) * 24 * 3600;
    const start = now - i * 24 * 3600;
    const dailyRow = db.prepare(`
      SELECT 
        SUM(CASE WHEN status = 'success' THEN actual_pnl - flash_fee ELSE 0 END) - SUM(gas_cost) as netPnl
      FROM trades
      WHERE timestamp >= ? AND timestamp < ? AND status IN ('success', 'reverted', 'failed')
    `).get(start, end) as { netPnl: number | null };

    const netPnl = dailyRow.netPnl || 0;
    if (netPnl < 0) {
      consecutiveNegDays++;
    } else {
      break;
    }
  }

  return {
    dailyNetPnl,
    hourlyThroughput,
    activePairs,
    conversionRate30d,
    consecutiveNegDays
  };
}

export function calculateBrainKPIs(chain: string): BrainKPIs {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const twentyFourHoursAgo = now - 24 * 3600;
  const decisionStats = db.prepare(`
    SELECT
      COUNT(*) as decisions24h,
      SUM(CASE WHEN final_action IN ('accept_live', 'accept_paper', 'explore_in_paper_only') THEN 1 ELSE 0 END) as accepted24h,
      SUM(CASE WHEN final_action = 'accept_paper' THEN 1 ELSE 0 END) as paperAccepted24h,
      SUM(CASE WHEN final_action = 'accept_live' THEN 1 ELSE 0 END) as liveAccepted24h,
      SUM(CASE WHEN final_action IN ('reject', 'brain_rejected') THEN 1 ELSE 0 END) as rejected24h,
      SUM(CASE WHEN final_action IN ('quarantine_fingerprint', 'quarantine_route_family') THEN 1 ELSE 0 END) as quarantined24h,
      SUM(CASE WHEN is_exploration = 1 THEN 1 ELSE 0 END) as exploration24h,
      AVG(brain_score) as avgScore24h,
      AVG(score_confidence) as avgConfidence24h,
      COALESCE(AVG(CASE WHEN final_action = 'accept_live' AND actual_pnl IS NOT NULL THEN ABS(expected_profit_usd - actual_pnl) ELSE NULL END), 0) as avgDrift24h
    FROM route_decisions
    WHERE chain = ? AND timestamp >= ?
  `).get(chain, twentyFourHoursAgo) as {
    decisions24h: number | null;
    accepted24h: number | null;
    paperAccepted24h: number | null;
    liveAccepted24h: number | null;
    rejected24h: number | null;
    quarantined24h: number | null;
    exploration24h: number | null;
    avgScore24h: number | null;
    avgConfidence24h: number | null;
    avgDrift24h: number | null;
  };

  const fingerprintStats = db.prepare(`
    SELECT
      COUNT(*) as activeQuarantines,
      COALESCE(MAX(CASE WHEN quarantine_status = 'active' THEN realized_pnl_24h ELSE NULL END), 0) as topFingerprintPnl24h
    FROM fingerprint_stats
    WHERE chain = ? AND quarantine_status = 'active'
  `).get(chain) as { activeQuarantines: number | null; topFingerprintPnl24h: number | null };

  const topFingerprintRow = db.prepare(`
    SELECT fingerprint, route_family as routeFamily, realized_pnl_24h as realizedPnl24h
    FROM fingerprint_stats
    WHERE chain = ?
    ORDER BY realized_pnl_24h DESC, updated_at DESC
    LIMIT 1
  `).get(chain) as { fingerprint: string; routeFamily: string; realizedPnl24h: number } | undefined;

  const brainHealth = parseSystemState<BrainHealthState>(getSystemState(`brain_health_${chain}`));
  const brainReview = parseSystemState<BrainReviewState>(getSystemState(`brain_review_${chain}`));
  const decisions24h = decisionStats.decisions24h || 0;
  const accepted24h = decisionStats.accepted24h || 0;
  const paperAccepted24h = decisionStats.paperAccepted24h || 0;
  const liveAccepted24h = decisionStats.liveAccepted24h || 0;
  const rejected24h = decisionStats.rejected24h || 0;
  const quarantined24h = decisionStats.quarantined24h || 0;
  const exploration24h = decisionStats.exploration24h || 0;
  const activeQuarantines = fingerprintStats.activeQuarantines || 0;
  const summary: BrainKPIs = {
    chain,
    decisions24h,
    acceptRate24h: decisions24h > 0 ? accepted24h / decisions24h : 0,
    paperAcceptRate24h: decisions24h > 0 ? paperAccepted24h / decisions24h : 0,
    liveAcceptRate24h: decisions24h > 0 ? liveAccepted24h / decisions24h : 0,
    rejectRate24h: decisions24h > 0 ? rejected24h / decisions24h : 0,
    quarantineRate24h: decisions24h > 0 ? quarantined24h / decisions24h : 0,
    explorationRate24h: decisions24h > 0 ? exploration24h / decisions24h : 0,
    avgScore24h: decisionStats.avgScore24h || 0,
    avgConfidence24h: decisionStats.avgConfidence24h || 0,
    avgDrift24h: decisionStats.avgDrift24h || 0,
    activeQuarantines,
    topFingerprint: topFingerprintRow?.fingerprint,
    topFingerprintPnl24h: fingerprintStats.topFingerprintPnl24h || topFingerprintRow?.realizedPnl24h || 0,
    degradedRouteFamilies: brainReview?.degradedRouteFamilies ?? [],
    policyVersion: brainHealth?.policyVersion,
    mode: brainHealth?.mode,
    regime: brainHealth?.regime,
    lastReviewAt: brainHealth?.lastReviewAt
  };

  setSystemState(`brain_kpis_${chain}`, JSON.stringify(summary));
  return summary;
}

export function runUpdateKPIsEngine() {
  const activePairs = getActivePairs();
  for (const pair of activePairs) {
    if (pair.id) {
      calculatePairKPIs(pair.id);
    }
  }
  runUpdateBrainKPIsEngine();
}

export interface CalibrationKPIs {
  pairId: number;
  paperWinRate: number;
  paperEv: number;
  paperReps: number;
  liveWinRate: number;
  liveEv: number;
  liveReps: number;
  /** Ratio of live win rate to paper win rate. <1 means paper was optimistic. */
  calibrationRatio: number;
}

export function calculateCalibrationKPIs(pairId: number, promotedAt: number): CalibrationKPIs {
  const db = getDb();

  // Paper period: trades before promotion
  const paperStats = db.prepare(`
    SELECT
      COUNT(*) as attempts,
      SUM(CASE WHEN simulated_executable_pnl > 0 THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN simulated_executable_pnl > 0 THEN simulated_executable_pnl ELSE NULL END) as avgProfit,
      AVG(gas_cost) as avgGas
    FROM trades
    WHERE pair_id = ? AND timestamp < ? AND status IN ('paper', 'paper_reverted')
  `).get(pairId, promotedAt) as { attempts: number; wins: number; avgProfit: number | null; avgGas: number | null };

  // Live period: trades after promotion (non-paper)
  const liveStats = db.prepare(`
    SELECT
      COUNT(*) as attempts,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN status = 'success' THEN actual_pnl ELSE NULL END) as avgProfit,
      AVG(gas_cost) as avgGas
    FROM trades
    WHERE pair_id = ? AND timestamp >= ? AND status IN ('success', 'reverted', 'failed')
  `).get(pairId, promotedAt) as { attempts: number; wins: number; avgProfit: number | null; avgGas: number | null };

  const paperAttempts = paperStats.attempts || 0;
  const paperWins = paperStats.wins || 0;
  const paperWinRate = paperAttempts > 0 ? paperWins / paperAttempts : 0;
  const paperAvgProfit = paperStats.avgProfit || 0;
  const paperAvgGas = paperStats.avgGas || 0;
  const paperEv = (paperWinRate * paperAvgProfit) - ((1 - paperWinRate) * paperAvgGas);

  const liveAttempts = liveStats.attempts || 0;
  const liveWins = liveStats.wins || 0;
  const liveWinRate = liveAttempts > 0 ? liveWins / liveAttempts : 0;
  const liveAvgProfit = liveStats.avgProfit || 0;
  const liveAvgGas = liveStats.avgGas || 0;
  const liveEv = (liveWinRate * liveAvgProfit) - ((1 - liveWinRate) * liveAvgGas);

  const calibrationRatio = paperWinRate > 0 ? liveWinRate / paperWinRate : 0;

  return {
    pairId,
    paperWinRate,
    paperEv,
    paperReps: paperAttempts,
    liveWinRate,
    liveEv,
    liveReps: liveAttempts,
    calibrationRatio
  };
}

function runUpdateBrainKPIsEngine(): void {
  for (const chain of getBrainChains()) {
    calculateBrainKPIs(chain);
  }
}

function getBrainChains(): string[] {
  const rows = getDb().prepare(`
    SELECT chain FROM route_decisions
    UNION
    SELECT chain FROM fingerprint_stats
    ORDER BY chain
  `).all() as { chain: string }[];
  return rows.map((row) => row.chain);
}

function parseSystemState<T>(value?: string): T | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}
