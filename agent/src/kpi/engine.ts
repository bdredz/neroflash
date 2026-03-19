import { getDb, PairKPIs, ChainKPIs, SystemKPIs, getActivePairs, updatePairKPIs } from 'neroflash-shared';

export function calculatePairKPIs(pairId: number): PairKPIs {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const fortyEightHoursAgo = now - 48 * 3600;

  // 48h stats
  const stats48h = db.prepare(`
    SELECT
      COUNT(*) as attempts,
      SUM(CASE WHEN status = 'success' THEN 1 WHEN status = 'paper' AND actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN status = 'success' THEN actual_pnl WHEN status = 'paper' AND actual_pnl > 0 THEN actual_pnl ELSE NULL END) as avgProfitPerWin,
      AVG(gas_cost) as avgGasCost
    FROM trades
    WHERE pair_id = ? AND timestamp >= ?
  `).get(pairId, fortyEightHoursAgo) as { attempts: number; wins: number; avgProfitPerWin: number | null; avgGasCost: number | null };

  // Paper trades (status='paper') SHOULD count toward totalReps for pair promotion decisions.
  const allRepsObj = db.prepare(`
    SELECT
      COUNT(*) as totalReps,
      COALESCE(SUM(CASE WHEN status != 'paper' THEN 1 ELSE 0 END), 0) as liveReps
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
    WHERE chain = ? AND timestamp >= ? AND status != 'paper'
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
    WHERE chain = ? AND timestamp >= ? AND status != 'paper'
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
    WHERE timestamp >= ? AND status != 'paper'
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
      WHERE timestamp >= ? AND timestamp < ? AND status != 'paper'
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

export function runUpdateKPIsEngine() {
  const activePairs = getActivePairs();
  for (const pair of activePairs) {
    if (pair.id) {
      calculatePairKPIs(pair.id);
    }
  }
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
      SUM(CASE WHEN actual_pnl > 0 THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN actual_pnl > 0 THEN actual_pnl ELSE NULL END) as avgProfit,
      AVG(gas_cost) as avgGas
    FROM trades
    WHERE pair_id = ? AND timestamp < ? AND status = 'paper'
  `).get(pairId, promotedAt) as { attempts: number; wins: number; avgProfit: number | null; avgGas: number | null };

  // Live period: trades after promotion (non-paper)
  const liveStats = db.prepare(`
    SELECT
      COUNT(*) as attempts,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as wins,
      AVG(CASE WHEN status = 'success' THEN actual_pnl ELSE NULL END) as avgProfit,
      AVG(gas_cost) as avgGas
    FROM trades
    WHERE pair_id = ? AND timestamp >= ? AND status != 'paper'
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
