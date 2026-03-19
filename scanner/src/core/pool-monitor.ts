import pino, { type Logger } from "pino";
import {
  createPublicClient,
  decodeEventLog,
  http,
  webSocket,
  type Address,
  type Chain,
  type PublicClient
} from "viem";
import { base, arbitrum, zkSync } from "viem/chains";
import type { ChainConfig, PoolState } from "neroflash-shared";
import type { DexConfig } from "../config/dexes";
import { PriceRegistry } from "./price-registry";

const CHAIN_BY_ID: Record<number, Chain> = {
  [base.id]: base,
  [arbitrum.id]: arbitrum,
  [zkSync.id]: zkSync
};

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
const MAX_LOG_BLOCK_RANGE = 2000n;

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
  private pollTimer?: ReturnType<typeof setInterval>;
  private lastPolledBlock = 0n;
  private isPolling = false;

  constructor(
    private readonly options: PoolMonitorOptions
  ) {
    this.logger = options.logger ?? pino({ name: `pool-monitor:${options.chain.name}` });
    this.onPoolUpdate = options.onPoolUpdate;
  }

  async start(): Promise<void> {
    if (this.isRunning) return;
    if (this.options.chain.supportsSubscriptions && !this.options.chain.wsRpc) {
      throw new Error(`Missing wsRpc for ${this.options.chain.name}`);
    }
    if (!this.options.chain.supportsSubscriptions && !this.options.chain.httpRpc) {
      throw new Error(`Missing httpRpc for ${this.options.chain.name}`);
    }
    this.isRunning = true;
    this.connect();
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.cleanup();
  }

  async addPool(pool: MonitoredPool): Promise<void> {
    const poolKey = pool.poolAddress.toLowerCase();
    this.pools.set(poolKey, { ...pool, poolAddress: poolKey });
    if (this.client && this.options.chain.supportsSubscriptions) {
      this.subscribePool(this.pools.get(poolKey)!);
    }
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

    const viemChain = CHAIN_BY_ID[this.options.chain.chainId];

    if (this.options.chain.supportsSubscriptions) {
      this.client = createPublicClient({
        chain: viemChain,
        transport: webSocket(this.options.chain.wsRpc)
      });
      this.watchHeartbeat();
      for (const pool of this.pools.values()) this.subscribePool(pool);
    } else {
      this.client = createPublicClient({
        chain: viemChain,
        transport: http(this.options.chain.httpRpc),
        // Disable getBlockNumber caching — we poll on our own schedule
        cacheTime: 0
      });
      this.startPolling();
    }

    this.logger.info(
      {
        chain: this.options.chain.name,
        pools: this.pools.size,
        mode: this.options.chain.supportsSubscriptions ? "websocket" : "polling"
      },
      "pool monitor connected"
    );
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

  private startPolling(): void {
    const intervalMs = Math.max(this.options.chain.blockTimeMs, 1000);

    const poll = async (): Promise<void> => {
      // Prevent concurrent polls — if previous poll is still running, skip
      if (this.isPolling) return;
      this.isPolling = true;

      try {
        if (!this.client || !this.isRunning) return;
        const currentBlock = await this.client.getBlockNumber();

        if (this.lastPolledBlock === 0n) {
          this.lastPolledBlock = currentBlock;
          this.lastBlockAt = Date.now();
          this.reconnectDelayMs = INITIAL_BACKOFF_MS;
          this.logger.info(
            { chain: this.options.chain.name, block: Number(currentBlock) },
            "polling initialized"
          );
          return;
        }

        // Always update lastBlockAt when we successfully get a block number
        this.lastBlockAt = Date.now();
        this.reconnectDelayMs = INITIAL_BACKOFF_MS;

        if (currentBlock <= this.lastPolledBlock) return;

        const addresses = Array.from(this.pools.keys()) as Address[];
        if (addresses.length === 0) {
          this.lastPolledBlock = currentBlock;
          return;
        }

        const fromBlock = this.lastPolledBlock + 1n;
        const maxToBlock = fromBlock + MAX_LOG_BLOCK_RANGE - 1n;
        const toBlock = currentBlock < maxToBlock ? currentBlock : maxToBlock;

        const logs = await this.client.getLogs({
          address: addresses,
          fromBlock,
          toBlock
        });

        // Only advance to what we actually fetched
        this.lastPolledBlock = toBlock;

        if (logs.length > 0) {
          this.logger.debug(
            { chain: this.options.chain.name, fromBlock: Number(fromBlock), toBlock: Number(toBlock), logCount: logs.length },
            "poll fetched logs"
          );
        }

        for (const log of logs) {
          const poolKey = log.address.toLowerCase();
          const pool = this.pools.get(poolKey);
          if (!pool) continue;

          try {
            const decoded = decodeEventLog({
              abi: pool.dex.poolEventAbi,
              data: log.data,
              topics: log.topics
            });
            // Fire-and-forget: don't let onPoolUpdate block the polling loop
            this.handleLogs(pool, [{ args: decoded.args as Record<string, unknown>, transactionHash: log.transactionHash }])
              .catch(err => this.logger.warn({ err, pool: pool.poolAddress }, "handleLogs error"));
          } catch {
            // Skip logs that don't match the expected event
          }
        }
      } catch (error) {
        this.reconnectCount += 1;
        this.lastError = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          { chain: this.options.chain.name, error: this.lastError },
          "polling error"
        );
      } finally {
        this.isPolling = false;
      }
    };

    void poll();
    this.pollTimer = setInterval(() => void poll(), intervalMs);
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
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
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
