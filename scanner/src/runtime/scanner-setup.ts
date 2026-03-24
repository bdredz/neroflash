import { MAX_FLASH_AMOUNT, closeDatabase, getActivePairs, getDb, type ChainConfig, type PriceQuote } from 'neroflash-shared';
import { parseEther } from 'viem';
import { getDexConfigByName } from '../config/dexes';
import type { PoolMonitor } from '../core/pool-monitor';
import type { Logger } from 'pino';
import { getEffectiveMaxFlashAmount } from '../execution/contract-limits';

export interface CliArgs {
  chain: string;
  paper: boolean;
}

export interface FlashAmountConfig {
  flashAmountUsd: number;
  effectiveMaxWei: bigint;
  source: 'config' | 'contract';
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

export async function getFlashAmountWei(priceQuote: PriceQuote, chain: ChainConfig): Promise<bigint> {
  const config = await getFlashAmountConfig(priceQuote, chain);
  return config.effectiveMaxWei;
}

export async function getFlashAmountConfig(
  priceQuote: PriceQuote,
  chain: ChainConfig
): Promise<FlashAmountConfig> {
  const flashAmountUsd = Number(process.env.FLASH_AMOUNT_USD ?? MAX_FLASH_AMOUNT);
  const configMaxWei = parseEther((flashAmountUsd / priceQuote.price).toFixed(6));
  const { effectiveMaxWei, source } = await getEffectiveMaxFlashAmount(chain, configMaxWei);
  return {
    flashAmountUsd,
    effectiveMaxWei,
    source,
  };
}

/**
 * Startup validation: verifies that pair pool addresses can be resolved
 * by the route finder's lookupPairId logic (case-insensitive).
 *
 * If any pair's pools would fail to match, the scanner logs an error
 * and exits. This prevents the silent data loss where 48,718 trades
 * were recorded with pair_id=0 because of case mismatch.
 */
export function validatePairLinkage(chain: string, logger: Logger): void {
  const db = getDb();
  const pairs = getActivePairs(chain);

  if (pairs.length === 0) {
    logger.warn({ chain }, 'No active pairs found for chain — scanner will run but cannot log linked trades');
    return;
  }

  let failures = 0;
  for (const pair of pairs) {
    const a = pair.poolAAddr.toLowerCase();
    const b = pair.poolBAddr.toLowerCase();
    const row = db.prepare(
      "SELECT id FROM pairs WHERE (LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?) OR (LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?)"
    ).get(a, b, b, a) as { id: number } | undefined;

    if (!row) {
      logger.error({
        chain,
        pairId: pair.id,
        poolA: pair.poolAAddr,
        poolB: pair.poolBAddr
      }, 'STARTUP VALIDATION FAILED: pair pool addresses do not resolve via lookupPairId');
      failures++;
    }
  }

  if (failures > 0) {
    throw new Error(
      `Pair linkage validation failed for ${failures}/${pairs.length} pairs on ${chain}. ` +
      `Refusing to start — all trades would be recorded with pair_id=0. ` +
      `Check pool addresses in the pairs table.`
    );
  }

  logger.info({ chain, pairs: pairs.length }, 'Pair linkage validation passed — all pairs resolvable');
}

export function registerShutdown(
  monitor: PoolMonitor,
  onShutdown?: () => void
): void {
  const shutdown = async (): Promise<void> => {
    onShutdown?.();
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
