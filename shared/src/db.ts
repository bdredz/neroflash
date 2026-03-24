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
  Incident,
  TelegramLogCategory,
  TelegramLogEntry,
} from './types';
import type {
  RouteDecisionRecord,
  FingerprintStats,
  BrainActionRecord,
} from './brain-types';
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
      status TEXT NOT NULL CHECK(status IN ('success','reverted','failed','paper','paper_reverted','paper_archived')),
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

    CREATE TABLE IF NOT EXISTS route_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      chain TEXT NOT NULL,
      route_key TEXT NOT NULL DEFAULT '',
      route_type TEXT NOT NULL,
      route_source TEXT NOT NULL,
      pair_id INTEGER NOT NULL DEFAULT 0,
      fingerprint TEXT NOT NULL,
      route_family TEXT NOT NULL,
      features_json TEXT NOT NULL,
      regime TEXT NOT NULL,
      brain_score REAL,
      score_confidence REAL,
      recommendation TEXT NOT NULL,
      final_action TEXT NOT NULL,
      decision_source TEXT NOT NULL DEFAULT 'brain',
      rejection_reasons_json TEXT NOT NULL,
      expected_profit_usd REAL NOT NULL,
      gas_cost_usd REAL NOT NULL,
      flash_amount TEXT NOT NULL DEFAULT '',
      policy_version TEXT NOT NULL,
      explanation_json TEXT NOT NULL,
      is_exploration INTEGER NOT NULL DEFAULT 0,
      trade_status TEXT,
      actual_pnl REAL,
      evaluated_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_route_decisions_chain_ts ON route_decisions(chain, timestamp);
    CREATE INDEX IF NOT EXISTS idx_route_decisions_fingerprint_ts ON route_decisions(fingerprint, timestamp);
    CREATE INDEX IF NOT EXISTS idx_route_decisions_route_family_ts ON route_decisions(route_family, timestamp);

    CREATE TABLE IF NOT EXISTS fingerprint_stats (
      fingerprint TEXT PRIMARY KEY,
      chain TEXT NOT NULL,
      route_family TEXT NOT NULL,
      attempts_1h INTEGER NOT NULL DEFAULT 0,
      attempts_24h INTEGER NOT NULL DEFAULT 0,
      paper_accepts_24h INTEGER NOT NULL DEFAULT 0,
      live_accepts_24h INTEGER NOT NULL DEFAULT 0,
      wins_24h INTEGER NOT NULL DEFAULT 0,
      reverts_24h INTEGER NOT NULL DEFAULT 0,
      realized_pnl_24h REAL NOT NULL DEFAULT 0,
      expected_pnl_24h REAL NOT NULL DEFAULT 0,
      drift_24h REAL NOT NULL DEFAULT 0,
      avg_confidence REAL NOT NULL DEFAULT 0,
      score_avg_24h REAL NOT NULL DEFAULT 0,
      last_seen_at INTEGER NOT NULL DEFAULT 0,
      quarantine_status TEXT NOT NULL DEFAULT 'clear',
      quarantine_reason TEXT,
      quarantine_until INTEGER,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_fingerprint_stats_chain ON fingerprint_stats(chain);
    CREATE INDEX IF NOT EXISTS idx_fingerprint_stats_route_family ON fingerprint_stats(route_family);

    CREATE TABLE IF NOT EXISTS brain_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      chain TEXT NOT NULL,
      action_type TEXT NOT NULL,
      fingerprint TEXT,
      route_family TEXT,
      old_value TEXT NOT NULL,
      new_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      policy_version TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_brain_actions_chain_ts ON brain_actions(chain, timestamp);

    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('CRITICAL','WARNING','INFO')),
      category TEXT NOT NULL,
      chain TEXT,
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      auto_action TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','auto_resolved','manually_resolved')),
      resolved_at INTEGER,
      resolution_note TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
    CREATE INDEX IF NOT EXISTS idx_incidents_severity ON incidents(severity, status);
    CREATE INDEX IF NOT EXISTS idx_incidents_ts ON incidents(timestamp);

    CREATE TABLE IF NOT EXISTS deploy_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      commit_hash TEXT,
      result TEXT NOT NULL,
      pipeline_pass INTEGER NOT NULL,
      pipeline_total INTEGER NOT NULL,
      perf_pass INTEGER NOT NULL,
      perf_total INTEGER NOT NULL,
      safety_pass INTEGER NOT NULL,
      safety_total INTEGER NOT NULL,
      failures_json TEXT NOT NULL DEFAULT '[]',
      warnings_json TEXT NOT NULL DEFAULT '[]',
      full_output TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS telegram_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('incident','lifecycle','health','command')),
      severity TEXT NOT NULL CHECK(severity IN ('CRITICAL','WARNING','INFO')),
      message TEXT NOT NULL,
      chain TEXT,
      incident_id INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_telegram_log_ts ON telegram_log(timestamp);
    CREATE INDEX IF NOT EXISTS idx_telegram_log_cat ON telegram_log(category, timestamp);

  `);

  ensureColumn('trades', 'route_source', 'TEXT');
  ensureColumn('trades', 'fingerprint', 'TEXT');
  ensureColumn('trades', 'brain_score', 'REAL');
  ensureColumn('trades', 'brain_confidence', 'REAL');
  ensureColumn('trades', 'brain_decision', 'TEXT');
  ensureColumn('trades', 'brain_regime', 'TEXT');
  ensureColumn('trades', 'brain_policy_version', 'TEXT');
  ensureColumn('trades', 'route_decision_id', 'INTEGER');
  ensureColumn('trades', 'revert_reason_code', 'TEXT');
  ensureColumn('trades', 'revert_reason_selector', 'TEXT');
  ensureColumn('trades', 'revert_reason_text', 'TEXT');
  ensureColumn('trades', 'failed_step_index', 'INTEGER');
  ensureColumn('trades', 'failed_at_stage', 'TEXT');
  ensureColumn('trades', 'selected_size_band_usd', 'REAL');
  ensureColumn('trades', 'quote_provenance', 'TEXT');
  ensureColumn('trades', 'quote_age_ms', 'REAL');
  ensureColumn('trades', 'quote_block', 'INTEGER');
  ensureColumn('trades', 'heuristic_expected_pnl', 'REAL');
  ensureColumn('trades', 'quoted_expected_pnl', 'REAL');
  ensureColumn('trades', 'simulated_executable_pnl', 'REAL');
  ensureColumn('trades', 'realized_pnl', 'REAL');
  ensureColumn('trades', 'gas_cost_estimated', 'REAL');
  ensureColumn('trades', 'gas_cost_realized', 'REAL');
  ensureColumn('trades', 'flash_fee_estimated', 'REAL');
  ensureColumn('trades', 'flash_fee_realized', 'REAL');

  ensureColumn('route_decisions', 'route_key', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('route_decisions', 'decision_source', "TEXT NOT NULL DEFAULT 'brain'");
  ensureColumn('route_decisions', 'flash_amount', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('route_decisions', 'is_exploration', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('route_decisions', 'trade_status', 'TEXT');
  ensureColumn('route_decisions', 'actual_pnl', 'REAL');
  ensureColumn('route_decisions', 'evaluated_at', 'INTEGER');
  ensureColumn('fingerprint_stats', 'quarantine_until', 'INTEGER');

  // Migrate trades CHECK constraint to include 'paper_reverted' status.
  // SQLite CHECK constraints can't be altered, so we recreate the table if needed.
  migrateTradesCheckConstraint();
}

function migrateTradesCheckConstraint(): void {
  // Check if the current CHECK constraint already includes paper_reverted
  const tableInfo = getDb().prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='trades'").get() as { sql: string } | undefined;
  if (!tableInfo || tableInfo.sql.includes('paper_reverted')) return;

  // Recreate table with updated constraint.
  // Must use explicit column list because ensureColumn appends columns at end
  // (different order than trades_new definition).
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS trades_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      pair_id INTEGER NOT NULL,
      route_type TEXT NOT NULL,
      route_source TEXT,
      fingerprint TEXT,
      brain_score REAL,
      brain_confidence REAL,
      brain_decision TEXT,
      brain_regime TEXT,
      route_decision_id INTEGER,
      brain_policy_version TEXT,
      flash_amount TEXT NOT NULL,
      expected_pnl REAL NOT NULL,
      actual_pnl REAL NOT NULL,
      gas_cost REAL NOT NULL,
      flash_fee REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success','reverted','failed','paper','paper_reverted','paper_archived')),
      detection_ms REAL NOT NULL,
      execution_ms REAL NOT NULL,
      block_number INTEGER NOT NULL
    );

    INSERT INTO trades_new (
      id, chain, timestamp, pair_id, route_type, route_source, fingerprint,
      brain_score, brain_confidence, brain_decision, brain_regime,
      route_decision_id, brain_policy_version, flash_amount, expected_pnl,
      actual_pnl, gas_cost, flash_fee, tx_hash, status, detection_ms,
      execution_ms, block_number
    )
    SELECT
      id, chain, timestamp, pair_id, route_type, route_source, fingerprint,
      brain_score, brain_confidence, brain_decision, brain_regime,
      route_decision_id, brain_policy_version, flash_amount, expected_pnl,
      actual_pnl, gas_cost, flash_fee, tx_hash, status, detection_ms,
      execution_ms, block_number
    FROM trades;

    DROP TABLE trades;
    ALTER TABLE trades_new RENAME TO trades;

    CREATE INDEX IF NOT EXISTS idx_trades_chain_ts ON trades(chain, timestamp);
    CREATE INDEX IF NOT EXISTS idx_trades_pair_id ON trades(pair_id);
    CREATE INDEX IF NOT EXISTS idx_trades_pair_timestamp ON trades(pair_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
  `);
}

function ensureColumn(
  table: string,
  column: string,
  definition: string
): void {
  // Validate identifiers to prevent SQL injection
  const safeIdentifier = /^[a-z_][a-z0-9_]*$/i;
  if (!safeIdentifier.test(table) || !safeIdentifier.test(column)) {
    throw new Error(`Invalid identifier in ensureColumn: table=${table}, column=${column}`);
  }
  // definition can include type + constraints like "TEXT DEFAULT ''"
  const safeDefinition = /^[a-zA-Z0-9_ '(),.]+$/;
  if (!safeDefinition.test(definition)) {
    throw new Error(`Invalid column definition in ensureColumn: ${definition}`);
  }
  const columns = getDb()
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  const hasColumn = columns.some((item) => item.name === column);
  if (!hasColumn) {
    getDb().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// --- Trades ---

const _insertTrade = (): Database.Statement =>
  getDb().prepare(`
    INSERT INTO trades (chain, timestamp, pair_id, route_type, route_source,
      fingerprint, brain_score, brain_confidence, brain_decision, brain_regime,
      route_decision_id, brain_policy_version, flash_amount, expected_pnl,
      actual_pnl, gas_cost, flash_fee, tx_hash, status, detection_ms,
      execution_ms, block_number, revert_reason_code, revert_reason_selector,
      revert_reason_text, failed_step_index, failed_at_stage, selected_size_band_usd,
      quote_provenance, quote_age_ms, quote_block,
      heuristic_expected_pnl, quoted_expected_pnl, simulated_executable_pnl, realized_pnl,
      gas_cost_estimated, gas_cost_realized, flash_fee_estimated, flash_fee_realized)
    VALUES (@chain, @timestamp, @pairId, @routeType, @routeSource,
      @fingerprint, @brainScore, @brainConfidence, @brainDecision, @brainRegime,
      @routeDecisionId, @brainPolicyVersion, @flashAmount, @expectedPnl,
      @actualPnl, @gasCost, @flashFee, @txHash, @status, @detectionMs,
      @executionMs, @blockNumber, @revertReasonCode, @revertReasonSelector,
      @revertReasonText, @failedStepIndex, @failedAtStage, @selectedSizeBandUsd,
      @quoteProvenance, @quoteAgeMs, @quoteBlock,
      @heuristicExpectedPnl, @quotedExpectedPnl, @simulatedExecutablePnl, @realizedPnl,
      @gasCostEstimated, @gasCostRealized, @flashFeeEstimated, @flashFeeRealized)
  `);

export function insertTrade(trade: Omit<Trade, 'id'>): number {
  const result = _insertTrade().run({
    ...trade,
    routeSource: trade.routeSource ?? '',
    fingerprint: trade.fingerprint ?? '',
    brainScore: trade.brainScore ?? null,
    brainConfidence: trade.brainConfidence ?? null,
    brainDecision: trade.brainDecision ?? '',
    brainRegime: trade.brainRegime ?? '',
    routeDecisionId: trade.routeDecisionId ?? null,
    brainPolicyVersion: trade.brainPolicyVersion ?? '',
    revertReasonCode: trade.revertReasonCode ?? null,
    revertReasonSelector: trade.revertReasonSelector ?? null,
    revertReasonText: trade.revertReasonText ?? null,
    failedStepIndex: trade.failedStepIndex ?? null,
    failedAtStage: trade.failedAtStage ?? null,
    selectedSizeBandUsd: trade.selectedSizeBandUsd ?? null,
    quoteProvenance: trade.quoteProvenance ?? null,
    quoteAgeMs: trade.quoteAgeMs ?? null,
    quoteBlock: trade.quoteBlock ?? null,
    heuristicExpectedPnl: trade.heuristicExpectedPnl ?? null,
    quotedExpectedPnl: trade.quotedExpectedPnl ?? null,
    simulatedExecutablePnl: trade.simulatedExecutablePnl ?? null,
    realizedPnl: trade.realizedPnl ?? null,
    gasCostEstimated: trade.gasCostEstimated ?? null,
    gasCostRealized: trade.gasCostRealized ?? null,
    flashFeeEstimated: trade.flashFeeEstimated ?? null,
    flashFeeRealized: trade.flashFeeRealized ?? null,
  });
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

// --- Pause State ---

export interface PauseState {
  level: 'live' | 'all';
  reason: string;
  expiresAt: number;
  pausedBy: string;
  pausedAt: number;
}

export function setPauseState(chain: string, state: PauseState): void {
  setSystemState(`pause_${chain}`, JSON.stringify(state));
}

export function clearPauseState(chain: string): void {
  getDb().prepare('DELETE FROM system_state WHERE key = ?').run(`pause_${chain}`);
}

export function getPauseState(chain: string): PauseState | null {
  const raw = getSystemState(`pause_${chain}`);
  if (!raw) return null;
  try { return JSON.parse(raw) as PauseState; } catch { return null; }
}

export function getActivePauses(): { chain: string; state: PauseState }[] {
  const rows = getDb().prepare("SELECT key, value FROM system_state WHERE key LIKE 'pause_%'").all() as { key: string; value: string }[];
  const results: { chain: string; state: PauseState }[] = [];
  for (const row of rows) {
    try {
      const state = JSON.parse(row.value) as PauseState;
      results.push({ chain: row.key.replace('pause_', ''), state });
    } catch { /* skip malformed */ }
  }
  return results;
}

export function autoResumeExpiredPauses(): string[] {
  const resumed: string[] = [];
  for (const { chain, state } of getActivePauses()) {
    if (Date.now() >= state.expiresAt) {
      clearPauseState(chain);
      resumed.push(chain);
    }
  }
  return resumed;
}

export function isChainPaused(chain: string): { paused: boolean; level?: 'live' | 'all'; reason?: string; expiresAt?: number } {
  // Global kill overrides everything
  if (getSystemState('kill_switch') === 'true') {
    return { paused: true, level: 'all', reason: 'Kill switch engaged' };
  }
  // Legacy global pause fallback
  if (getSystemState('system_paused') === 'true') {
    const chainState = getPauseState(chain);
    if (!chainState) {
      return { paused: true, level: 'all', reason: 'System paused (legacy)' };
    }
  }
  const state = getPauseState(chain);
  if (!state) return { paused: false };
  // Check if expired
  if (Date.now() >= state.expiresAt) {
    clearPauseState(chain);
    return { paused: false };
  }
  return { paused: true, level: state.level, reason: state.reason, expiresAt: state.expiresAt };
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

// --- Probability Brain ---

const _insertRouteDecision = (): Database.Statement =>
  getDb().prepare(`
    INSERT INTO route_decisions (timestamp, chain, pair_id, route_type,
      route_source, route_key, route_family, fingerprint, features_json,
      regime, brain_score, score_confidence, recommendation, final_action,
      decision_source, rejection_reasons_json, expected_profit_usd,
      gas_cost_usd, flash_amount, policy_version, explanation_json,
      is_exploration, trade_status, actual_pnl, evaluated_at)
    VALUES (@timestamp, @chain, @pairId, @routeType, @routeSource, @routeKey,
      @routeFamily, @fingerprint, @featuresJson, @regime, @brainScore,
      @scoreConfidence, @recommendedAction, @appliedAction, @decisionSource,
      @rejectionReasonsJson, @expectedProfitUsd, @gasCostUsd, @flashAmount,
      @policyVersion, @explanationJson, @isExploration, @tradeStatus,
      @actualPnl, @evaluatedAt)
  `);

const ROUTE_DECISION_SELECT = `
  SELECT
    id,
    timestamp,
    chain,
    pair_id,
    route_type,
    route_source,
    route_key,
    route_family,
    fingerprint,
    features_json,
    regime,
    brain_score,
    score_confidence,
    recommendation AS recommended_action,
    final_action AS applied_action,
    decision_source,
    rejection_reasons_json,
    expected_profit_usd,
    gas_cost_usd,
    flash_amount,
    explanation_json,
    policy_version,
    is_exploration,
    trade_status,
    actual_pnl,
    evaluated_at
  FROM route_decisions
`;

export function insertRouteDecision(
  decision: Omit<RouteDecisionRecord, 'id'>
): number {
  const result = _insertRouteDecision().run(decision);
  return result.lastInsertRowid as number;
}

export function updateRouteDecisionFinalAction(
  decisionId: number,
  finalAction: string
): void {
  getDb()
    .prepare('UPDATE route_decisions SET final_action = ? WHERE id = ?')
    .run(finalAction, decisionId);
}

export function updateRouteDecisionOutcome(
  decisionId: number,
  outcome: { tradeStatus: string; actualPnl: number; evaluatedAt: number }
): void {
  getDb().prepare(`
    UPDATE route_decisions
    SET trade_status = @tradeStatus,
        actual_pnl = @actualPnl,
        evaluated_at = @evaluatedAt
    WHERE id = @decisionId
  `).run({ decisionId, ...outcome });
}

export function getRecentRouteDecisions(
  limit: number = 100,
  chain?: string
): RouteDecisionRecord[] {
  if (chain) {
    return mapRows<RouteDecisionRecord>(
      getDb()
        .prepare(`${ROUTE_DECISION_SELECT} WHERE chain = ? ORDER BY timestamp DESC LIMIT ?`)
        .all(chain, limit) as Record<string, unknown>[]
    );
  }
  return mapRows<RouteDecisionRecord>(
    getDb()
      .prepare(`${ROUTE_DECISION_SELECT} ORDER BY timestamp DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[]
  );
}

export function getRouteDecisionsSince(
  since: number,
  chain?: string
): RouteDecisionRecord[] {
  if (chain) {
    return mapRows<RouteDecisionRecord>(
      getDb()
        .prepare(
          `${ROUTE_DECISION_SELECT} WHERE timestamp >= ? AND chain = ? ORDER BY timestamp DESC`
        )
        .all(since, chain) as Record<string, unknown>[]
    );
  }
  return mapRows<RouteDecisionRecord>(
    getDb()
      .prepare(`${ROUTE_DECISION_SELECT} WHERE timestamp >= ? ORDER BY timestamp DESC`)
      .all(since) as Record<string, unknown>[]
  );
}

export function getFingerprintPerformanceRollups(
  chain: string,
  since1h: number,
  since24h: number
): FingerprintStats[] {
  return mapRows<FingerprintStats>(
    getDb().prepare(`
      SELECT
        fingerprint,
        chain,
        route_family,
        SUM(CASE WHEN timestamp >= @since1h THEN 1 ELSE 0 END) AS attempts_1h,
        COUNT(*) AS attempts_24h,
        SUM(CASE
          WHEN final_action IN ('accept_paper', 'explore_in_paper_only') THEN 1
          ELSE 0
        END) AS paper_accepts_24h,
        SUM(CASE WHEN final_action = 'accept_live' THEN 1 ELSE 0 END) AS live_accepts_24h,
        SUM(CASE WHEN final_action = 'accept_live' AND actual_pnl > 0 THEN 1 ELSE 0 END) AS wins_24h,
        SUM(CASE
          WHEN trade_status IN ('reverted', 'failed', 'paper_reverted', 'build_failed') THEN 1
          ELSE 0
        END) AS reverts_24h,
        COALESCE(SUM(CASE WHEN final_action = 'accept_live' THEN actual_pnl ELSE NULL END), 0) AS realized_pnl_24h,
        COALESCE(SUM(expected_profit_usd), 0) AS expected_pnl_24h,
        COALESCE(AVG(CASE
          WHEN final_action = 'accept_live' AND actual_pnl IS NOT NULL THEN ABS(expected_profit_usd - actual_pnl)
          ELSE NULL
        END), 0) AS avg_drift_24h,
        COALESCE(AVG(brain_score), 0) AS avg_score_24h,
        COALESCE(AVG(score_confidence), 0) AS avg_confidence_24h,
        MAX(timestamp) AS last_seen_at,
        'clear' AS quarantine_status,
        NULL AS quarantine_reason,
        NULL AS quarantine_until,
        CAST(strftime('%s', 'now') AS INTEGER) AS updated_at
      FROM route_decisions
      WHERE chain = @chain AND timestamp >= @since24h
      GROUP BY fingerprint, chain, route_family
      ORDER BY expected_pnl_24h DESC
    `).all({ chain, since1h, since24h }) as Record<string, unknown>[]
  );
}

export function upsertFingerprintStats(stats: FingerprintStats): void {
  getDb()
    .prepare(`
      INSERT INTO fingerprint_stats (fingerprint, chain, route_family,
        attempts_1h, attempts_24h, paper_accepts_24h, live_accepts_24h,
        wins_24h, reverts_24h, realized_pnl_24h, expected_pnl_24h, drift_24h,
        avg_confidence, score_avg_24h, last_seen_at, quarantine_status,
        quarantine_reason, quarantine_until, updated_at)
      VALUES (@fingerprint, @chain, @routeFamily, @attempts1h, @attempts24h,
        @paperAccepts24h, @liveAccepts24h, @wins24h, @reverts24h,
        @realizedPnl24h, @expectedPnl24h, @avgDrift24h, @avgConfidence24h,
        @avgScore24h, @lastSeenAt, @quarantineStatus, @quarantineReason,
        @quarantineUntil, @updatedAt)
      ON CONFLICT(fingerprint) DO UPDATE SET
        chain = excluded.chain,
        route_family = excluded.route_family,
        attempts_1h = excluded.attempts_1h,
        attempts_24h = excluded.attempts_24h,
        paper_accepts_24h = excluded.paper_accepts_24h,
        live_accepts_24h = excluded.live_accepts_24h,
        wins_24h = excluded.wins_24h,
        reverts_24h = excluded.reverts_24h,
        realized_pnl_24h = excluded.realized_pnl_24h,
        expected_pnl_24h = excluded.expected_pnl_24h,
        drift_24h = excluded.drift_24h,
        avg_confidence = excluded.avg_confidence,
        score_avg_24h = excluded.score_avg_24h,
        last_seen_at = excluded.last_seen_at,
        quarantine_status = excluded.quarantine_status,
        quarantine_reason = excluded.quarantine_reason,
        quarantine_until = excluded.quarantine_until,
        updated_at = excluded.updated_at
    `)
    .run(stats);
}

export function getFingerprintStats(
  chain?: string,
  fingerprint?: string
): FingerprintStats[] {
  if (fingerprint) {
    return mapRows<FingerprintStats>(
      getDb()
        .prepare(`
          SELECT
            fingerprint,
            chain,
            route_family,
            attempts_1h,
            attempts_24h,
            paper_accepts_24h,
            live_accepts_24h,
            wins_24h,
            reverts_24h,
            realized_pnl_24h,
            expected_pnl_24h,
            drift_24h AS avg_drift_24h,
            score_avg_24h AS avg_score_24h,
            avg_confidence AS avg_confidence_24h,
            last_seen_at,
            quarantine_status,
            quarantine_reason,
            quarantine_until,
            updated_at
          FROM fingerprint_stats
          WHERE fingerprint = ?
        `)
        .all(fingerprint) as Record<string, unknown>[]
    );
  }
  if (chain) {
    return mapRows<FingerprintStats>(
      getDb()
        .prepare(`
          SELECT
            fingerprint,
            chain,
            route_family,
            attempts_1h,
            attempts_24h,
            paper_accepts_24h,
            live_accepts_24h,
            wins_24h,
            reverts_24h,
            realized_pnl_24h,
            expected_pnl_24h,
            drift_24h AS avg_drift_24h,
            score_avg_24h AS avg_score_24h,
            avg_confidence AS avg_confidence_24h,
            last_seen_at,
            quarantine_status,
            quarantine_reason,
            quarantine_until,
            updated_at
          FROM fingerprint_stats
          WHERE chain = ?
          ORDER BY updated_at DESC
        `)
        .all(chain) as Record<string, unknown>[]
    );
  }
  return mapRows<FingerprintStats>(
    getDb()
      .prepare(`
        SELECT
          fingerprint,
          chain,
          route_family,
          attempts_1h,
          attempts_24h,
          paper_accepts_24h,
          live_accepts_24h,
          wins_24h,
          reverts_24h,
          realized_pnl_24h,
          expected_pnl_24h,
          drift_24h AS avg_drift_24h,
          score_avg_24h AS avg_score_24h,
          avg_confidence AS avg_confidence_24h,
          last_seen_at,
          quarantine_status,
          quarantine_reason,
          quarantine_until,
          updated_at
        FROM fingerprint_stats
        ORDER BY updated_at DESC
      `)
      .all() as Record<string, unknown>[]
  );
}

export function insertBrainAction(
  action: Omit<BrainActionRecord, 'id'>
): number {
  const result = getDb()
    .prepare(`
      INSERT INTO brain_actions (timestamp, chain, action_type, fingerprint,
        route_family, old_value, new_value, reason, evidence_json,
        policy_version)
      VALUES (@timestamp, @chain, @actionType, @fingerprint, @routeFamily,
        @oldValue, @newValue, @reason, @evidenceJson, @policyVersion)
    `)
    .run(action);
  return result.lastInsertRowid as number;
}

export function getRecentBrainActions(
  limit: number = 100,
  chain?: string
): BrainActionRecord[] {
  if (chain) {
    return mapRows<BrainActionRecord>(
      getDb()
        .prepare(
          'SELECT * FROM brain_actions WHERE chain = ? ORDER BY timestamp DESC LIMIT ?'
        )
        .all(chain, limit) as Record<string, unknown>[]
    );
  }
  return mapRows<BrainActionRecord>(
    getDb()
      .prepare('SELECT * FROM brain_actions ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[]
  );
}

// --- Incidents ---

export function insertIncident(incident: Omit<Incident, 'id' | 'resolvedAt' | 'resolutionNote'>): number {
  const stmt = getDb().prepare(`
    INSERT INTO incidents (timestamp, severity, category, chain, summary, details_json, auto_action, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    incident.timestamp, incident.severity, incident.category, incident.chain,
    incident.summary, incident.detailsJson, incident.autoAction, incident.status
  );
  return result.lastInsertRowid as number;
}

export function resolveIncident(id: number, status: 'auto_resolved' | 'manually_resolved', note?: string): void {
  getDb().prepare(`
    UPDATE incidents SET status = ?, resolved_at = ?, resolution_note = ?
    WHERE id = ? AND status = 'open'
  `).run(status, Math.floor(Date.now() / 1000), note ?? null, id);
}

export function resolveIncidentsByCategory(category: string, chain: string | null, note?: string): void {
  const now = Math.floor(Date.now() / 1000);
  if (chain) {
    getDb().prepare(`
      UPDATE incidents SET status = 'auto_resolved', resolved_at = ?, resolution_note = ?
      WHERE category = ? AND chain = ? AND status = 'open'
    `).run(now, note ?? 'condition cleared', category, chain);
  } else {
    getDb().prepare(`
      UPDATE incidents SET status = 'auto_resolved', resolved_at = ?, resolution_note = ?
      WHERE category = ? AND status = 'open'
    `).run(now, note ?? 'condition cleared', category);
  }
}

export function getOpenIncidents(): Incident[] {
  return mapRows<Incident>(
    getDb().prepare(`SELECT * FROM incidents WHERE status = 'open' ORDER BY severity, timestamp DESC`).all() as Record<string, unknown>[]
  );
}

export function getRecentIncidents(limit: number = 20): Incident[] {
  return mapRows<Incident>(
    getDb().prepare(`SELECT * FROM incidents ORDER BY timestamp DESC LIMIT ?`).all(limit) as Record<string, unknown>[]
  );
}

// --- Telegram Log ---

export function insertTelegramLog(entry: {
  category: TelegramLogCategory;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  message: string;
  chain?: string | null;
  incidentId?: number | null;
}): void {
  getDb().prepare(`
    INSERT INTO telegram_log (timestamp, category, severity, message, chain, incident_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    Math.floor(Date.now() / 1000),
    entry.category, entry.severity, entry.message,
    entry.chain ?? null, entry.incidentId ?? null
  );
}

export function getRecentTelegramMessages(since?: number, limit: number = 100): TelegramLogEntry[] {
  if (since) {
    return mapRows<TelegramLogEntry>(
      getDb().prepare(`SELECT * FROM telegram_log WHERE timestamp >= ? ORDER BY timestamp ASC LIMIT ?`)
        .all(since, limit) as Record<string, unknown>[]
    );
  }
  return mapRows<TelegramLogEntry>(
    getDb().prepare(`SELECT * FROM telegram_log ORDER BY timestamp DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[]
  );
}

export function countRecentIncidentReopens(category: string, chain: string | null, windowSeconds: number): number {
  const since = Math.floor(Date.now() / 1000) - windowSeconds;
  if (chain) {
    const row = getDb().prepare(`
      SELECT COUNT(*) as cnt FROM incidents WHERE category = ? AND chain = ? AND timestamp >= ?
    `).get(category, chain, since) as { cnt: number };
    return row.cnt;
  }
  const row = getDb().prepare(`
    SELECT COUNT(*) as cnt FROM incidents WHERE category = ? AND timestamp >= ?
  `).get(category, since) as { cnt: number };
  return row.cnt;
}
