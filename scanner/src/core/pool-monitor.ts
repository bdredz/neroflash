import pino, { type Logger } from "pino";
import {
  createPublicClient,
  webSocket,
  type Address,
  type PublicClient
} from "viem";
import type { ChainConfig, PoolState } from "neroflash-shared";
import type { DexConfig } from "../config/dexes";
import { PriceRegistry } from "./price-registry";

export interface MonitoredPool {
  poolAddress: string;
  dex: DexConfig;
  token0: string;
  token1: string;
  feeBps: number;
}

export interface PoolMonitorOptions {
  chain: ChainConfig;
  registry: PriceRegistry;
  logger?: Logger;
  onPoolUpdate?: (pool: PoolState) => Promise<void> | void;
}

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

export class PoolMonitor {
  private client?: PublicClient;
  private readonly logger: Logger;
  private readonly pools = new Map<string, MonitoredPool>();
  private readonly unwatchers = new Map<string, () => void>();
  private readonly onPoolUpdate?: PoolMonitorOptions["onPoolUpdate"];
  private reconnectDelayMs = INITIAL_BACKOFF_MS;
  private reconnectTimer?: NodeJS.Timeout;
  private isRunning = false;
  private heartbeatUnwatch?: () => void;
  private lastBlockAt?: number;
  private lastPoolUpdateAt?: number;
  private reconnectCount = 0;
  private lastError?: string;

  constructor(
    private readonly options: PoolMonitorOptions
  ) {
    this.logger = options.logger ?? pino({ name: `pool-monitor:${options.chain.name}` });
    this.onPoolUpdate = options.onPoolUpdate;
  }

  async start(): Promise<void> {
    if (this.isRunning) return;
    if (!this.options.chain.wsRpc) throw new Error(`Missing wsRpc for ${this.options.chain.name}`);
    this.isRunning = true;
    this.connect();
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.cleanup();
  }

  async addPool(pool: MonitoredPool): Promise<void> {
    const poolKey = pool.poolAddress.toLowerCase();
    this.pools.set(poolKey, { ...pool, poolAddress: poolKey });
    if (this.client) this.subscribePool(this.pools.get(poolKey)!);
  }

  removePool(poolAddress: string): void {
    const poolKey = poolAddress.toLowerCase();
    this.pools.delete(poolKey);
    this.options.registry.removePool(poolKey);
    this.unwatchers.get(poolKey)?.();
    this.unwatchers.delete(poolKey);
  }

  private connect(): void {
    this.cleanup();
    this.client = createPublicClient({
      transport: webSocket(this.options.chain.wsRpc)
    });
    this.watchHeartbeat();
    for (const pool of this.pools.values()) this.subscribePool(pool);
    this.logger.info({ chain: this.options.chain.name, pools: this.pools.size }, "pool monitor connected");
  }

  private watchHeartbeat(): void {
    if (!this.client) return;
    this.heartbeatUnwatch = this.client.watchBlockNumber({
      onBlockNumber: () => {
        this.reconnectDelayMs = INITIAL_BACKOFF_MS;
        this.lastBlockAt = Date.now();
      },
      onError: (error) => {
        this.scheduleReconnect(error);
      }
    });
  }

  private subscribePool(pool: MonitoredPool): void {
    if (!this.client) return;
    this.unwatchers.get(pool.poolAddress)?.();

    const eventName = pool.dex.eventKind === "sync" ? "Sync" : "Swap";
    const unwatch = this.client.watchContractEvent({
      address: pool.poolAddress as Address,
      abi: pool.dex.poolEventAbi,
      eventName,
      onLogs: (logs) => {
        void this.handleLogs(pool, logs);
      },
      onError: (error) => {
        this.scheduleReconnect(error);
      }
    });

    this.unwatchers.set(pool.poolAddress, unwatch);
  }

  private async handleLogs(
    pool: MonitoredPool,
    logs: readonly {
      args?: Record<string, unknown>;
      transactionHash?: `0x${string}`;
    }[]
  ): Promise<void> {
    for (const log of logs) {
      const nextPool = this.buildPoolState(pool, log.args ?? {});
      if (!nextPool) continue;
      const stored = this.options.registry.updatePool(nextPool);
      this.lastPoolUpdateAt = Date.now();
      await this.onPoolUpdate?.(stored);
    }
  }

  private buildPoolState(
    pool: MonitoredPool,
    args: Record<string, unknown>
  ): PoolState | undefined {
    const baseState = {
      poolAddress: pool.poolAddress,
      chain: this.options.chain.name,
      dex: pool.dex.name,
      token0: pool.token0.toLowerCase(),
      token1: pool.token1.toLowerCase(),
      feeBps: pool.feeBps,
      lastUpdated: Date.now()
    };

    if (pool.dex.eventKind === "sync") {
      const reserve0 = args.reserve0;
      const reserve1 = args.reserve1;
      if (typeof reserve0 !== "bigint" || typeof reserve1 !== "bigint") return undefined;
      return { ...baseState, dexType: "v2", reserve0, reserve1 };
    }

    const sqrtPriceX96 = args.sqrtPriceX96;
    const liquidity = args.liquidity;
    const tick = args.tick;
    if (typeof sqrtPriceX96 !== "bigint" || typeof liquidity !== "bigint" || typeof tick !== "number") {
      return undefined;
    }
    return { ...baseState, dexType: "v3", sqrtPriceX96, liquidity, tick };
  }

  private scheduleReconnect(error: unknown): void {
    if (!this.isRunning || this.reconnectTimer) return;

    const delayMs = this.reconnectDelayMs;
    this.reconnectCount += 1;
    this.lastError = error instanceof Error ? error.message : String(error);
    this.logger.warn({ chain: this.options.chain.name, delayMs, error }, "pool monitor reconnect scheduled");
    this.reconnectDelayMs = Math.min(delayMs * 2, MAX_BACKOFF_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.isRunning) this.connect();
    }, delayMs);
  }

  private cleanup(): void {
    for (const unwatch of this.unwatchers.values()) unwatch();
    this.unwatchers.clear();
    this.heartbeatUnwatch?.();
    this.heartbeatUnwatch = undefined;
    this.client = undefined;
  }

  getHealthSnapshot(): {
    connected: boolean;
    watchedPools: number;
    reconnectCount: number;
    lastBlockAt?: number;
    lastPoolUpdateAt?: number;
    lastError?: string;
  } {
    return {
      connected: this.isRunning && this.client !== undefined,
      watchedPools: this.pools.size,
      reconnectCount: this.reconnectCount,
      lastBlockAt: this.lastBlockAt,
      lastPoolUpdateAt: this.lastPoolUpdateAt,
      lastError: this.lastError
    };
  }
}
