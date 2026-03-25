import { MAX_FLASH_AMOUNT, closeDatabase, getActivePairs, getDb, type ChainConfig, type PriceQuote } from 'neroflash-shared';
import { parseEther, createPublicClient, http, type PublicClient, type Address } from 'viem';
import { getDexConfigByName } from '../config/dexes';
import type { PoolMonitor, MonitoredPool } from '../core/pool-monitor';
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

const V3_POOL_FEE_ABI = [
  {
    inputs: [],
    name: 'fee',
    outputs: [{ name: '', type: 'uint24' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

export type FeeSource = 'on_chain' | 'default' | 'default_fallback';

export interface ResolvedFee {
  feeBps: number;
  feeSource: FeeSource;
}

/**
 * Resolve authoritative fee for a pool.
 *
 * V3-family pools (excluding Camelot/Algebra): query immutable fee() on-chain.
 * On-chain fee() returns uint24 (e.g. 500 = 0.05% = 5 bps).
 *
 * Camelot/Algebra pools: skip RPC (they use dynamic fees and the Algebra quoter
 * does not take a fee parameter). Return DEX default with source='default'.
 *
 * V2/other pools: use DEX default (fee is not pool-specific).
 *
 * On RPC failure for V3: fallback to default with 'default_fallback' source.
 */
export async function resolvePoolFeeBps(
  client: PublicClient | null,
  poolAddress: string,
  monitorModel: string,
  dexType: string,
  defaultFeeBps: number,
): Promise<ResolvedFee> {
  // Non-V3 monitor model: fee is not pool-specific
  if (monitorModel !== 'v3') {
    return { feeBps: defaultFeeBps, feeSource: 'default' };
  }

  // Camelot/Algebra: dynamic fees, no fee() function, quoter handles internally
  if (dexType === 'camelot') {
    return { feeBps: defaultFeeBps, feeSource: 'default' };
  }

  if (!client) {
    return { feeBps: defaultFeeBps, feeSource: 'default_fallback' };
  }

  try {
    const feeRaw = await client.readContract({
      address: poolAddress as Address,
      abi: V3_POOL_FEE_ABI,
      functionName: 'fee',
    });
    // On-chain fee() returns uint24 in hundredths of a bps (e.g. 500 = 5 bps)
    const feeBps = Number(feeRaw) / 100;
    return { feeBps, feeSource: 'on_chain' };
  } catch {
    return { feeBps: defaultFeeBps, feeSource: 'default_fallback' };
  }
}

export async function seedPools(
  monitor: PoolMonitor,
  chainConfig: ChainConfig,
  logger: Logger,
): Promise<void> {
  const chain = chainConfig.name;
  const pairs = getActivePairs(chain);

  // Create a temporary client for startup fee queries only
  const client = createPublicClient({
    transport: http(chainConfig.httpRpc),
  });

  // Resolve all V3 pool fees in parallel
  const feeQueries: Promise<{ pool: MonitoredPool; resolved: ResolvedFee }>[] = [];

  for (const pair of pairs) {
    const dexA = getDexConfigByName(pair.dexA);
    const dexB = getDexConfigByName(pair.dexB);

    feeQueries.push(
      resolvePoolFeeBps(client, pair.poolAAddr, dexA.monitorModel, dexA.type, dexA.defaultFeeBps)
        .then(resolved => ({
          pool: {
            poolAddress: pair.poolAAddr,
            dex: dexA,
            token0: pair.tokenIn,
            token1: pair.tokenOut,
            feeBps: resolved.feeBps,
          },
          resolved,
        }))
    );
    feeQueries.push(
      resolvePoolFeeBps(client, pair.poolBAddr, dexB.monitorModel, dexB.type, dexB.defaultFeeBps)
        .then(resolved => ({
          pool: {
            poolAddress: pair.poolBAddr,
            dex: dexB,
            token0: pair.tokenIn,
            token1: pair.tokenOut,
            feeBps: resolved.feeBps,
          },
          resolved,
        }))
    );
  }

  const results = await Promise.all(feeQueries);

  for (const { pool, resolved } of results) {
    logger.info({
      event: 'pool_fee_audit',
      poolAddress: pool.poolAddress,
      dexName: pool.dex.name,
      dexType: pool.dex.type,
      monitorModel: pool.dex.monitorModel,
      defaultFeeBps: pool.dex.defaultFeeBps,
      loadedFeeBps: pool.feeBps,
      feeSource: resolved.feeSource,
      chain,
    }, `pool fee resolved: ${pool.feeBps} bps (${resolved.feeSource})`);

    void monitor.addPool(pool);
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
