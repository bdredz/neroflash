import type { PriceHealthSnapshot } from 'neroflash-shared';
import { getSystemState } from 'neroflash-shared';

// ---------------------------------------------------------------------------
// Full typed interfaces for the scanner health JSON blob written to
// system_state by RuntimeHealthTracker.writeSummary()
// ---------------------------------------------------------------------------

export interface WebsocketHealthSnapshot {
  connected: boolean;
  watchedPools: number;
  reconnectCount: number;
  lastBlockAt?: number;
  lastPoolUpdateAt?: number;
  lastError?: string;
  freshnessMs?: number;
}

export interface RpcHealthSnapshot {
  healthy: boolean;
  lastLatencyMs?: number;
  source?: 'rpc' | 'fallback';
  lastUpdated?: number;
}

export interface DbWriteHealthSnapshot {
  healthy: boolean;
  lastSuccessAt?: number;
  lastFailureAt?: number;
  lastError?: string;
}

export interface RouteStats {
  detected: number;
  accepted: number;
  rejected: number;
  rejectionReasons: Record<string, number>;
}

export interface ScannerHealthSnapshot {
  chain: string;
  timestamp: number;
  degraded: boolean;
  price: PriceHealthSnapshot | null;
  websocket: WebsocketHealthSnapshot;
  rpc: RpcHealthSnapshot;
  dbWrite: DbWriteHealthSnapshot;
  blockStale: boolean;
  /** @deprecated Use blockStale instead */
  stuckLoop?: boolean;
  routeStats?: RouteStats;
}

// ---------------------------------------------------------------------------
// Utility: parse scanner health from system_state
// ---------------------------------------------------------------------------

export function parseScannerHealth(chain: string): ScannerHealthSnapshot | undefined {
  const raw = getSystemState(`scanner_health_${chain}`);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as ScannerHealthSnapshot;
  } catch {
    return undefined;
  }
}
