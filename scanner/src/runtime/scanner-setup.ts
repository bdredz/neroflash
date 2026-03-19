import { MAX_FLASH_AMOUNT, closeDatabase, getActivePairs, type ChainConfig, type PriceQuote } from 'neroflash-shared';
import { parseEther } from 'viem';
import { getDexConfigByName } from '../config/dexes';
import type { PoolMonitor } from '../core/pool-monitor';

export interface CliArgs {
  chain: string;
  paper: boolean;
}

export function parseArgs(args: string[]): CliArgs {
  const chainIndex = args.indexOf('--chain');
  const hasChainValue = chainIndex >= 0 && args[chainIndex + 1] !== undefined;
  return {
    chain: hasChainValue ? args[chainIndex + 1] : 'base',
    paper: args.includes('--paper')
  };
}

export function seedPools(monitor: PoolMonitor, chain: string): void {
  for (const pair of getActivePairs(chain)) {
    const dexA = getDexConfigByName(pair.dexA);
    const dexB = getDexConfigByName(pair.dexB);
    void monitor.addPool({
      poolAddress: pair.poolAAddr,
      dex: dexA,
      token0: pair.tokenIn,
      token1: pair.tokenOut,
      feeBps: dexA.defaultFeeBps
    });
    void monitor.addPool({
      poolAddress: pair.poolBAddr,
      dex: dexB,
      token0: pair.tokenIn,
      token1: pair.tokenOut,
      feeBps: dexB.defaultFeeBps
    });
  }
}

export function getFlashAmountWei(priceQuote: PriceQuote): bigint {
  const flashAmountUsd = Number(process.env.FLASH_AMOUNT_USD ?? MAX_FLASH_AMOUNT);
  return parseEther((flashAmountUsd / priceQuote.price).toFixed(6));
}

export function registerShutdown(monitor: PoolMonitor): void {
  const shutdown = async (): Promise<void> => {
    await monitor.stop();
    closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}
