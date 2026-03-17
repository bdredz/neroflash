import type { PoolState } from "neroflash-shared";

function normalizeKey(value: string): string {
  return value.toLowerCase();
}

function getPairKey(chain: string, token0: string, token1: string): string {
  const [left, right] = [normalizeKey(token0), normalizeKey(token1)].sort();
  return `${normalizeKey(chain)}:${left}:${right}`;
}

export class PriceRegistry {
  private readonly pools = new Map<string, PoolState>();
  private readonly pairIndex = new Map<string, Set<string>>();

  constructor(private readonly maxPools = 10_000) {}

  updatePool(pool: PoolState): PoolState {
    const poolKey = normalizeKey(pool.poolAddress);
    const previous = this.pools.get(poolKey);

    if (!previous && this.pools.size >= this.maxPools) {
      this.evictOldestPool();
    }

    if (previous) {
      this.removeIndex(previous);
    }

    const nextPool = { ...previous, ...pool, poolAddress: poolKey };
    this.pools.set(poolKey, nextPool);
    this.addIndex(nextPool);
    return nextPool;
  }

  getPool(poolAddress: string): PoolState | undefined {
    return this.pools.get(normalizeKey(poolAddress));
  }

  getAllPoolsForPair(chain: string, token0: string, token1: string): PoolState[] {
    const pairKey = getPairKey(chain, token0, token1);
    const poolKeys = this.pairIndex.get(pairKey);

    if (!poolKeys) {
      return [];
    }

    return [...poolKeys]
      .map((poolKey) => this.pools.get(poolKey))
      .filter((pool): pool is PoolState => pool !== undefined);
  }

  getAllPools(chain?: string): PoolState[] {
    const pools = [...this.pools.values()];

    if (!chain) {
      return pools;
    }

    const normalizedChain = normalizeKey(chain);
    return pools.filter((pool) => normalizeKey(pool.chain) === normalizedChain);
  }

  removePool(poolAddress: string): boolean {
    const poolKey = normalizeKey(poolAddress);
    const pool = this.pools.get(poolKey);

    if (!pool) {
      return false;
    }

    this.removeIndex(pool);
    return this.pools.delete(poolKey);
  }

  private addIndex(pool: PoolState): void {
    const pairKey = getPairKey(pool.chain, pool.token0, pool.token1);
    const poolKeys = this.pairIndex.get(pairKey) ?? new Set<string>();
    poolKeys.add(pool.poolAddress);
    this.pairIndex.set(pairKey, poolKeys);
  }

  private removeIndex(pool: PoolState): void {
    const pairKey = getPairKey(pool.chain, pool.token0, pool.token1);
    const poolKeys = this.pairIndex.get(pairKey);

    if (!poolKeys) {
      return;
    }

    poolKeys.delete(pool.poolAddress);
    if (poolKeys.size === 0) {
      this.pairIndex.delete(pairKey);
    }
  }

  private evictOldestPool(): void {
    let oldest: PoolState | undefined;

    for (const pool of this.pools.values()) {
      if (!oldest || pool.lastUpdated < oldest.lastUpdated) {
        oldest = pool;
      }
    }

    if (oldest) {
      this.removePool(oldest.poolAddress);
    }
  }
}
