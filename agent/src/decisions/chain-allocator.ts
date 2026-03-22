import {
  getSystemState,
  setSystemState,
  ChainAllocation,
  insertAgentDecision,
  getActiveChainNames
} from 'neroflash-shared';
import { calculateChainKPIs } from '../kpi/engine';

export function runChainAllocator(): ChainAllocation[] {
  const chains = getActiveChainNames();
  const allocations: ChainAllocation[] = [];
  const scores: { chain: string; score: number }[] = [];
  
  let sumScores = 0;
  for (const chain of chains) {
    const kpis = calculateChainKPIs(chain);
    // Add small epsilon to avoid divide by zero if all scores are 0
    const score = Math.max(kpis.performanceScore, 0.01);
    scores.push({ chain, score });
    sumScores += score;
  }

  for (const { chain, score } of scores) {
    const priority = score / sumScores;
    // Base max concurrent pairs on priority (e.g. max system-wide pairs is 100, proportioned)
    const MAX_SYSTEM_CONCURRENT = 100;
    const maxConcurrentPairs = Math.max(1, Math.round(priority * MAX_SYSTEM_CONCURRENT));
    
    allocations.push({
      chain,
      priority,
      maxConcurrentPairs
    });

    // Save allocation to system_state so scanner can pick up
    setSystemState(`priority_${chain}`, priority.toString());
    setSystemState(`max_pairs_${chain}`, maxConcurrentPairs.toString());
  }

  return allocations;
}
