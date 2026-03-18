import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import type {
  Trade,
  Pair,
  PairStatus,
  PairKPIs,
  AgentDecision,
  DailySummary,
  SystemState,
} from './types';
import { DB_PATH } from './constants';

// ---------------------------------------------------------------------------
// Row Mapper — converts snake_case DB rows to camelCase TypeScript interfaces
// better-sqlite3 returns raw column names (snake_case) but our interfaces use
// camelCase. This mapper bridges the gap for all SELECT * queries.
// ---------------------------------------------------------------------------

function snakeToCamel(s: string): string {
  return s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function mapRow<T>(row: Record<string, unknown>): T {
  const mapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    mapped[snakeToCamel(key)] = value;
  }
  return mapped as T;
}

function mapRows<T>(rows: Record<string, unknown>[]): T[] {
  return rows.map((row) => mapRow<T>(row));
}

let db: Database.Database;

// --- Initialization ---

export function initDatabase(dbPath?: string): Database.Database {
  const resolvedPath = dbPath || DB_PATH;
  const dir = path.dirname(resolvedPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  createSchema();
  return db;
}

export function getDb(): Database.Database {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  return db;
}

export function closeDatabase(): void {
  if (db) {
    db.close();
  }
}

// --- Schema ---

function createSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      pair_id INTEGER NOT NULL,
      route_type TEXT NOT NULL,
      flash_amount TEXT NOT NULL,
      expected_pnl REAL NOT NULL,
      actual_pnl REAL NOT NULL,
      gas_cost REAL NOT NULL,
      flash_fee REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success','reverted','failed','paper')),
      detection_ms REAL NOT NULL,
      execution_ms REAL NOT NULL,
      block_number INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trades_chain_ts ON trades(chain, timestamp);
    CREATE INDEX IF NOT EXISTS idx_trades_pair_id ON trades(pair_id);
    CREATE INDEX IF NOT EXISTS idx_trades_pair_timestamp ON trades(pair_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);

    CREATE TABLE IF NOT EXISTS pairs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain TEXT NOT NULL,
      dex_a TEXT NOT NULL,
      dex_b TEXT NOT NULL,
      token_in TEXT NOT NULL,
      token_out TEXT NOT NULL,
      pool_a_addr TEXT NOT NULL,
      pool_b_addr TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'discovered'
        CHECK(status IN ('discovered','paper','live','optimized','degraded','archived')),
      tvl_usd REAL NOT NULL DEFAULT 0,
      win_rate_48h REAL NOT NULL DEFAULT 0,
      ev_48h REAL NOT NULL DEFAULT 0,
      total_reps INTEGER NOT NULL DEFAULT 0,
      live_reps INTEGER NOT NULL DEFAULT 0,
      flash_size REAL NOT NULL DEFAULT 0,
      last_trade INTEGER,
      created_at INTEGER NOT NULL,
      promoted_at INTEGER,
      archived_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_pairs_status ON pairs(status);
    CREATE INDEX IF NOT EXISTS idx_pairs_chain ON pairs(chain);

    CREATE TABLE IF NOT EXISTS agent_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      decision TEXT NOT NULL,
      pair_id INTEGER,
      chain TEXT NOT NULL,
      reasoning TEXT NOT NULL,
      old_value TEXT NOT NULL,
      new_value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_decisions_ts ON agent_decisions(timestamp);

    CREATE TABLE IF NOT EXISTS daily_summary (
      date TEXT PRIMARY KEY,
      total_wins INTEGER NOT NULL DEFAULT 0,
      total_attempts INTEGER NOT NULL DEFAULT 0,
      gross_profit REAL NOT NULL DEFAULT 0,
      gas_spent REAL NOT NULL DEFAULT 0,
      flash_fees REAL NOT NULL DEFAULT 0,
      net_profit REAL NOT NULL DEFAULT 0,
      active_pairs INTEGER NOT NULL DEFAULT 0,
      pairs_promoted INTEGER NOT NULL DEFAULT 0,
      pairs_archived INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS system_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scanner_heartbeats (
      chain TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL,
      pools_count INTEGER NOT NULL DEFAULT 0,
      routes_evaluated INTEGER NOT NULL DEFAULT 0,
      paper_trades INTEGER NOT NULL DEFAULT 0,
      uptime_seconds INTEGER NOT NULL DEFAULT 0
    );

  `);
}

// --- Trades ---

const _insertTrade = (): Database.Statement =>
  getDb().prepare(`
    INSERT INTO trades (chain, timestamp, pair_id, route_type, flash_amount,
      expected_pnl, actual_pnl, gas_cost, flash_fee, tx_hash, status,
      detection_ms, execution_ms, block_number)
    VALUES (@chain, @timestamp, @pairId, @routeType, @flashAmount,
      @expectedPnl, @actualPnl, @gasCost, @flashFee, @txHash, @status,
      @detectionMs, @executionMs, @blockNumber)
  `);

export function insertTrade(trade: Omit<Trade, 'id'>): number {
  const result = _insertTrade().run(trade);
  return result.lastInsertRowid as number;
}

export function getTradesSince(since: number, chain?: string): Trade[] {
  if (chain) {
    return mapRows<Trade>(getDb()
      .prepare('SELECT * FROM trades WHERE timestamp >= ? AND chain = ? ORDER BY timestamp DESC')
      .all(since, chain) as Record<string, unknown>[]);
  }
  return mapRows<Trade>(getDb()
    .prepare('SELECT * FROM trades WHERE timestamp >= ? ORDER BY timestamp DESC')
    .all(since) as Record<string, unknown>[]);
}

export function getTradesForPair(pairId: number, since?: number): Trade[] {
  if (since) {
    return mapRows<Trade>(getDb()
      .prepare('SELECT * FROM trades WHERE pair_id = ? AND timestamp >= ? ORDER BY timestamp DESC')
      .all(pairId, since) as Record<string, unknown>[]);
  }
  return mapRows<Trade>(getDb()
    .prepare('SELECT * FROM trades WHERE pair_id = ? ORDER BY timestamp DESC')
    .all(pairId) as Record<string, unknown>[]);
}

// --- Pairs ---

const _insertPair = (): Database.Statement =>
  getDb().prepare(`
    INSERT INTO pairs (chain, dex_a, dex_b, token_in, token_out, pool_a_addr, pool_b_addr,
      status, tvl_usd, created_at)
    VALUES (@chain, @dexA, @dexB, @tokenIn, @tokenOut, @poolAAddr, @poolBAddr,
      @status, @tvlUsd, @createdAt)
  `);

export function insertPair(pair: Omit<Pair, 'id' | 'winRate48h' | 'ev48h' | 'totalReps' | 'liveReps' | 'flashSize' | 'lastTrade' | 'promotedAt' | 'archivedAt'>): number {
  const result = _insertPair().run(pair);
  return result.lastInsertRowid as number;
}

export function updatePairStatus(pairId: number, status: PairStatus): void {
  const now = Math.floor(Date.now() / 1000);
  const updates: Record<string, unknown> = { status, pairId };

  if (status === 'live' || status === 'optimized') {
    updates.promotedAt = now;
    getDb().prepare('UPDATE pairs SET status = @status, promoted_at = @promotedAt WHERE id = @pairId').run(updates);
  } else if (status === 'archived') {
    updates.archivedAt = now;
    getDb().prepare('UPDATE pairs SET status = @status, archived_at = @archivedAt WHERE id = @pairId').run(updates);
  } else {
    getDb().prepare('UPDATE pairs SET status = @status WHERE id = @pairId').run(updates);
  }
}

export function updatePairKPIs(pairId: number, kpis: Partial<PairKPIs> & { flashSize?: number; lastTrade?: number }): void {
  const fields: string[] = [];
  const values: Record<string, unknown> = { pairId };

  if (kpis.winRate48h !== undefined) { fields.push('win_rate_48h = @winRate48h'); values.winRate48h = kpis.winRate48h; }
  if (kpis.expectedValue48h !== undefined) { fields.push('ev_48h = @ev48h'); values.ev48h = kpis.expectedValue48h; }
  if (kpis.totalReps !== undefined) { fields.push('total_reps = @totalReps'); values.totalReps = kpis.totalReps; }
  if (kpis.liveReps !== undefined) { fields.push('live_reps = @liveReps'); values.liveReps = kpis.liveReps; }
  if (kpis.flashSize !== undefined) { fields.push('flash_size = @flashSize'); values.flashSize = kpis.flashSize; }
  if (kpis.lastTrade !== undefined) { fields.push('last_trade = @lastTrade'); values.lastTrade = kpis.lastTrade; }

  if (fields.length === 0) return;
  getDb().prepare(`UPDATE pairs SET ${fields.join(', ')} WHERE id = @pairId`).run(values);
}

export function getActivePairs(chain?: string): Pair[] {
  if (chain) {
    return mapRows<Pair>(getDb()
      .prepare("SELECT * FROM pairs WHERE status IN ('paper','live','optimized') AND chain = ?")
      .all(chain) as Record<string, unknown>[]);
  }
  return mapRows<Pair>(getDb()
    .prepare("SELECT * FROM pairs WHERE status IN ('paper','live','optimized')")
    .all() as Record<string, unknown>[]);
}

export function getPairsByStatus(status: PairStatus, chain?: string): Pair[] {
  if (chain) {
    return mapRows<Pair>(getDb()
      .prepare('SELECT * FROM pairs WHERE status = ? AND chain = ?')
      .all(status, chain) as Record<string, unknown>[]);
  }
  return mapRows<Pair>(getDb()
    .prepare('SELECT * FROM pairs WHERE status = ?')
    .all(status) as Record<string, unknown>[]);
}

export function getPairById(pairId: number): Pair | undefined {
  const row = getDb().prepare('SELECT * FROM pairs WHERE id = ?').get(pairId) as Record<string, unknown> | undefined;
  return row ? mapRow<Pair>(row) : undefined;
}

// --- Agent Decisions ---

export function insertAgentDecision(decision: Omit<AgentDecision, 'id'>): number {
  const result = getDb().prepare(`
    INSERT INTO agent_decisions (timestamp, decision, pair_id, chain, reasoning, old_value, new_value)
    VALUES (@timestamp, @decision, @pairId, @chain, @reasoning, @oldValue, @newValue)
  `).run(decision);
  return result.lastInsertRowid as number;
}

export function getRecentDecisions(limit: number = 50): AgentDecision[] {
  return mapRows<AgentDecision>(getDb()
    .prepare('SELECT * FROM agent_decisions ORDER BY timestamp DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[]);
}

// --- Daily Summary ---

export function insertDailySummary(summary: DailySummary): void {
  getDb().prepare(`
    INSERT OR REPLACE INTO daily_summary (date, total_wins, total_attempts, gross_profit,
      gas_spent, flash_fees, net_profit, active_pairs, pairs_promoted, pairs_archived)
    VALUES (@date, @totalWins, @totalAttempts, @grossProfit,
      @gasSpent, @flashFees, @netProfit, @activePairs, @pairsPromoted, @pairsArchived)
  `).run(summary);
}

export function getDailySummaries(days: number = 30): DailySummary[] {
  return mapRows<DailySummary>(getDb()
    .prepare('SELECT * FROM daily_summary ORDER BY date DESC LIMIT ?')
    .all(days) as Record<string, unknown>[]);
}

export function getDailySummary(date: string): DailySummary | undefined {
  const row = getDb()
    .prepare('SELECT * FROM daily_summary WHERE date = ?')
    .get(date) as Record<string, unknown> | undefined;
  return row ? mapRow<DailySummary>(row) : undefined;
}

// --- System State ---

export function getSystemState(key: string): string | undefined {
  const row = getDb().prepare('SELECT value FROM system_state WHERE key = ?').get(key) as SystemState | undefined;
  return row?.value;
}

export function setSystemState(key: string, value: string): void {
  getDb().prepare('INSERT OR REPLACE INTO system_state (key, value) VALUES (?, ?)').run(key, value);
}

export function getAllSystemState(): SystemState[] {
  return getDb().prepare('SELECT * FROM system_state').all() as SystemState[];
}

// --- Scanner Heartbeats ---

export interface HeartbeatData {
  chain: string;
  timestamp: number;
  poolsCount: number;
  routesEvaluated: number;
  paperTrades: number;
  uptimeSeconds: number;
}

export function upsertHeartbeat(data: HeartbeatData): void {
  getDb().prepare(`
    INSERT OR REPLACE INTO scanner_heartbeats (chain, timestamp, pools_count, routes_evaluated, paper_trades, uptime_seconds)
    VALUES (@chain, @timestamp, @poolsCount, @routesEvaluated, @paperTrades, @uptimeSeconds)
  `).run(data);
}

export function getHeartbeats(): HeartbeatData[] {
  return mapRows<HeartbeatData>(getDb()
    .prepare('SELECT * FROM scanner_heartbeats').all() as Record<string, unknown>[]);
}

export function getHeartbeat(chain: string): HeartbeatData | undefined {
  const row = getDb()
    .prepare('SELECT * FROM scanner_heartbeats WHERE chain = ?')
    .get(chain) as Record<string, unknown> | undefined;
  return row ? mapRow<HeartbeatData>(row) : undefined;
}
