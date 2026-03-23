import {
  getDb,
  getActivePairs,
  updatePairKPIs,
  insertAgentDecision,
  getSystemState,
  setSystemState,
  ChainKPIs,
  getActiveChainNames
} from 'neroflash-shared';
import { calculatePairKPIs, calculateChainKPIs } from '../kpi/engine';

export function runParameterOptimizer() {
  const db = getDb();
  const pairs = db.prepare('SELECT * FROM pairs WHERE status IN (?, ?, ?)').all('live', 'optimized', 'degraded') as any[];
  const now = Math.floor(Date.now() / 1000);

  // 1. Flash loan sizing
  for (const pair of pairs) {
    if (!pair.id) continue;
    
    // Refresh KPIs
    const kpis = calculatePairKPIs(pair.id);
    let newFlashSize = pair.flash_size || 0;
    
    // Linear scale by win rate (e.g. 0% to 20%)
    const wr = Math.min(Math.max(kpis.winRate48h, 0), 0.20);
    const fraction = wr / 0.20;

    if (kpis.liveReps < 50) {
      // New live: $1K-$5K
      newFlashSize = 1000 + (4000 * fraction);
    } else if (kpis.liveReps >= 50 && kpis.liveReps < 200) {
      // Established: $5K-$20K
      newFlashSize = 5000 + (15000 * fraction);
    } else if (kpis.liveReps >= 200) {
      // Optimized: $20K-$50K
      newFlashSize = 20000 + (30000 * fraction);
    }
    
    // Round to nearest 100
    newFlashSize = Math.floor(newFlashSize / 100) * 100;
    
    if (newFlashSize !== pair.flash_size) {
      updatePairKPIs(pair.id, { flashSize: newFlashSize });
      insertAgentDecision({
        timestamp: now,
        decision: 'FLASH_SIZE_UPDATE',
        pairId: pair.id,
        chain: pair.chain,
        reasoning: JSON.stringify({ liveReps: kpis.liveReps, winRate: kpis.winRate48h }),
        oldValue: pair.flash_size.toString(),
        newValue: newFlashSize.toString()
      });
    }
  }

  // 2. Chain-wide metrics (gas & profit)
  const chains = getActiveChainNames();
  for (const chain of chains) {
    const chainKpis: ChainKPIs = calculateChainKPIs(chain);
    
    // Min profit: tighten if gasEfficiency > 15%
    const minProfitKey = `min_profit_${chain}`;
    let currentMinProfit = parseFloat(getSystemState(minProfitKey) || '0.50');
    
    if (chainKpis.gasEfficiency > 0.15) {
      currentMinProfit += 0.10; // tighten (increase threshold)
      setSystemState(minProfitKey, currentMinProfit.toString());
      insertAgentDecision({
        timestamp: now,
        decision: 'MIN_PROFIT_TIGHTEN',
        pairId: null,
        chain,
        reasoning: `Gas efficiency ${(chainKpis.gasEfficiency * 100).toFixed(1)}% > 15%`,
        oldValue: (currentMinProfit - 0.10).toString(),
        newValue: currentMinProfit.toString()
      });
    }

    // Gas ceiling logic
    const recentTrades = db.prepare(`
      SELECT AVG(gas_cost) as avgGas 
      FROM trades 
      WHERE chain = ? AND timestamp >= ? AND status IN ('success', 'reverted', 'failed')
    `).get(chain, now - 3600) as { avgGas: number | null };
    
    const avgGas = recentTrades.avgGas;
    const gasCeilingKey = `gas_ceiling_${chain}`;
    let currentCeiling = parseFloat(getSystemState(gasCeilingKey) || '1.00'); // usd

    if (avgGas !== null && avgGas > currentCeiling * 0.8) {
      // if avg gas is near ceiling, raise it linearly up to $5.00
      const newCeiling = Math.min(Number((currentCeiling * 1.5).toFixed(2)), 5.00);
      if (newCeiling > currentCeiling) {
        setSystemState(gasCeilingKey, newCeiling.toString());
        insertAgentDecision({
          timestamp: now,
          decision: 'GAS_CEILING_RAISE',
          pairId: null,
          chain,
          reasoning: `Avg gas ${avgGas.toFixed(2)} near old ceiling ${currentCeiling.toFixed(2)}`,
          oldValue: currentCeiling.toString(),
          newValue: newCeiling.toString()
        });
      }
    }
  }
}
