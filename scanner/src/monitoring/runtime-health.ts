import { setSystemState, type PriceHealthSnapshot } from 'neroflash-shared';
import type { ChainConfig } from 'neroflash-shared';
import type { PoolMonitor } from '../core/pool-monitor';

interface DbWriteState {
  healthy: boolean;
  lastSuccessAt?: number;
  lastFailureAt?: number;
  lastError?: string;
}

interface RpcState {
  healthy: boolean;
  lastLatencyMs?: number;
  source?: 'rpc' | 'fallback';
  lastUpdated?: number;
}

export interface RuntimeHealthSnapshot {
  dbWrite: DbWriteState;
  price?: PriceHealthSnapshot;
  rpc: RpcState;
  routeStats: {
    detected: number;
    accepted: number;
    rejected: number;
    rejectionReasons: Record<string, number>;
  };
  regime: 'normal' | 'price_feed_degraded' | 'rpc_degraded' | 'scanner_degraded' | 'gas_spike' | 'fast_market' | 'dislocated' | 'calm';
}

export class RuntimeHealthTracker {
  private dbWrite: DbWriteState = { healthy: true };
  private price?: PriceHealthSnapshot;
  private rpc: RpcState = { healthy: true };
  private routeDetected = 0;
  private routeAccepted = 0;
  private rejectionCounts: Record<string, number> = {};

  recordDbWrite(error?: unknown): void {
    if (!error) {
      this.dbWrite = {
        healthy: true,
        lastSuccessAt: Date.now(),
        lastFailureAt: this.dbWrite.lastFailureAt,
        lastError: this.dbWrite.lastError
      };
      return;
    }

    this.dbWrite = {
      healthy: false,
      lastSuccessAt: this.dbWrite.lastSuccessAt,
      lastFailureAt: Date.now(),
      lastError: error instanceof Error ? error.message : 'Unknown DB write error'
    };
  }

  recordPrice(snapshot?: PriceHealthSnapshot): void {
    this.price = snapshot;
  }

  recordRouteDetected(): void {
    this.routeDetected++;
  }

  recordRouteAccepted(): void {
    this.routeAccepted++;
  }

  recordRejection(reason: string): void {
    this.rejectionCounts[reason] = (this.rejectionCounts[reason] || 0) + 1;
  }

  recordRpc(latencyMs: number, source: 'rpc' | 'fallback'): void {
    this.rpc = {
      healthy: source === 'rpc',
      lastLatencyMs: latencyMs,
      source,
      lastUpdated: Date.now()
    };
  }

  getSnapshot(): RuntimeHealthSnapshot {
    return {
      dbWrite: { ...this.dbWrite },
      price: this.price ? { ...this.price } : undefined,
      rpc: { ...this.rpc },
      routeStats: {
        detected: this.routeDetected,
        accepted: this.routeAccepted,
        rejected: this.routeDetected - this.routeAccepted,
        rejectionReasons: { ...this.rejectionCounts }
      },
      regime: 'normal'
    };
  }

  isDegraded(): boolean {
    return (
      (this.price !== undefined && !this.price.healthy) ||
      this.price?.degraded === true ||
      !this.rpc.healthy ||
      !this.dbWrite.healthy
    );
  }

  writeSummary(chain: ChainConfig, monitor: PoolMonitor): void {
    const monitorHealth = monitor.getHealthSnapshot();
    const now = Date.now();
    const wsFreshnessMs = monitorHealth.lastBlockAt
      ? now - monitorHealth.lastBlockAt
      : undefined;
    const loopFreshnessMs = monitorHealth.lastPoolUpdateAt
      ? now - monitorHealth.lastPoolUpdateAt
      : undefined;
    // block_stale: true if we previously received blocks but RPC stopped
    // delivering them for 5+ min. This detects zombie scanners (process alive
    // but data pipeline dead) without false-positiving on low-activity pools.
    const blockStale =
      monitorHealth.lastBlockAt !== undefined &&
      wsFreshnessMs !== undefined &&
      wsFreshnessMs > 300_000;

    const summary = {
      chain: chain.name,
      timestamp: now,
      degraded:
        (this.price !== undefined && !this.price.healthy) ||
        this.price?.degraded === true ||
        !this.rpc.healthy ||
        !this.dbWrite.healthy ||
        blockStale,
      price: this.price ?? null,
      websocket: {
        connected: monitorHealth.connected,
        watchedPools: monitorHealth.watchedPools,
        reconnectCount: monitorHealth.reconnectCount,
        lastBlockAt: monitorHealth.lastBlockAt,
        lastPoolUpdateAt: monitorHealth.lastPoolUpdateAt,
        lastError: monitorHealth.lastError,
        freshnessMs: wsFreshnessMs
      },
      rpc: this.rpc,
      dbWrite: this.dbWrite,
      blockStale,
      routeStats: {
        detected: this.routeDetected,
        accepted: this.routeAccepted,
        rejected: this.routeDetected - this.routeAccepted,
        rejectionReasons: { ...this.rejectionCounts },
      },
    };

    setSystemState(`scanner_health_${chain.name}`, JSON.stringify(summary));

    // Reset interval counters after writing. Each snapshot reflects only the
    // activity since the previous write (typically 60s), not cumulative totals.
    this.routeDetected = 0;
    this.routeAccepted = 0;
    this.rejectionCounts = {};
  }
}
