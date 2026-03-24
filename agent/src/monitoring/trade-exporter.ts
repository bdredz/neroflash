// agent/src/monitoring/trade-exporter.ts
//
// Incremental JSONL export of all trades to data/trades/YYYY-MM-DD.jsonl.
// Runs on every 30-min audit cycle + on startup.
// Commits and pushes to git so any session can run E2E analysis without SSH.

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { getDb, getSystemState, setSystemState } from 'neroflash-shared';
import logger from '../logger';

const log = logger.child({ component: 'trade-exporter' });

// process.cwd() is the repo root — PM2 starts the agent from /home/ubuntu (repo root)
const REPO_ROOT = process.cwd();
const TRADES_DIR = path.join(REPO_ROOT, 'data/trades');

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function utcDateKey(timestampSeconds: number): string {
  return new Date(timestampSeconds * 1000).toISOString().slice(0, 10);
}

interface RawTradeRow {
  id: number;
  chain: string;
  timestamp: number;
  pair_id: number;
  route_type: string;
  route_source: string;
  fingerprint: string;
  brain_score: number | null;
  brain_confidence: number | null;
  brain_decision: string;
  brain_regime: string;
  route_decision_id: number | null;
  brain_policy_version: string;
  flash_amount: string;
  expected_pnl: number;
  actual_pnl: number;
  gas_cost: number;
  flash_fee: number;
  tx_hash: string;
  status: string;
  detection_ms: number;
  execution_ms: number;
  block_number: number;
  revert_reason_code: string | null;
  revert_reason_selector: string | null;
  revert_reason_text: string | null;
  failed_step_index: number | null;
  failed_at_stage: string | null;
  selected_size_band_usd: number | null;
  quote_provenance: string | null;
  quote_age_ms: number | null;
  quote_block: number | null;
  heuristic_expected_pnl: number | null;
  quoted_expected_pnl: number | null;
  simulated_executable_pnl: number | null;
  realized_pnl: number | null;
  gas_cost_estimated: number | null;
  gas_cost_realized: number | null;
  flash_fee_estimated: number | null;
  flash_fee_realized: number | null;
}

function rowToRecord(row: RawTradeRow): Record<string, unknown> {
  return {
    id: row.id,
    chain: row.chain,
    timestamp: row.timestamp,
    dateUtc: utcDateKey(row.timestamp),
    pairId: row.pair_id,
    routeType: row.route_type,
    routeSource: row.route_source,
    fingerprint: row.fingerprint,
    brainScore: row.brain_score,
    brainConfidence: row.brain_confidence,
    brainDecision: row.brain_decision,
    brainRegime: row.brain_regime,
    routeDecisionId: row.route_decision_id,
    brainPolicyVersion: row.brain_policy_version,
    flashAmount: row.flash_amount,
    expectedPnl: row.expected_pnl,
    actualPnl: row.actual_pnl,
    gasCost: row.gas_cost,
    flashFee: row.flash_fee,
    txHash: row.tx_hash,
    status: row.status,
    detectionMs: row.detection_ms,
    executionMs: row.execution_ms,
    blockNumber: row.block_number,
    revertReasonCode: row.revert_reason_code,
    revertReasonSelector: row.revert_reason_selector,
    revertReasonText: row.revert_reason_text,
    failedStepIndex: row.failed_step_index,
    failedAtStage: row.failed_at_stage,
    selectedSizeBandUsd: row.selected_size_band_usd,
    quoteProvenance: row.quote_provenance,
    quoteAgeMs: row.quote_age_ms,
    quoteBlock: row.quote_block,
    heuristicExpectedPnl: row.heuristic_expected_pnl,
    quotedExpectedPnl: row.quoted_expected_pnl,
    simulatedExecutablePnl: row.simulated_executable_pnl,
    realizedPnl: row.realized_pnl,
    gasCostEstimated: row.gas_cost_estimated,
    gasCostRealized: row.gas_cost_realized,
    flashFeeEstimated: row.flash_fee_estimated,
    flashFeeRealized: row.flash_fee_realized,
  };
}

export function runTradeExport(): { exported: number; files: string[] } {
  const db = getDb();

  const cursorStr = getSystemState('trade_export_cursor');
  const cursor = cursorStr ? parseInt(cursorStr, 10) : 0;

  const rows = db.prepare(`
    SELECT * FROM trades WHERE timestamp > ? ORDER BY timestamp ASC
  `).all(cursor) as RawTradeRow[];

  if (rows.length === 0) {
    log.debug({ cursor }, 'No new trades to export');
    return { exported: 0, files: [] };
  }

  if (rows.length > 10_000) {
    log.warn({ count: rows.length }, 'Large initial export — this may take a moment');
  }

  ensureDir(TRADES_DIR);

  // Group by UTC date
  const byDate = new Map<string, RawTradeRow[]>();
  for (const row of rows) {
    const dk = utcDateKey(row.timestamp);
    if (!byDate.has(dk)) byDate.set(dk, []);
    byDate.get(dk)!.push(row);
  }

  const writtenFiles: string[] = [];

  for (const [dateKey, dateRows] of byDate) {
    const filePath = path.join(TRADES_DIR, `${dateKey}.jsonl`);
    const lines = dateRows.map(r => JSON.stringify(rowToRecord(r))).join('\n') + '\n';
    fs.appendFileSync(filePath, lines, 'utf-8');
    writtenFiles.push(filePath);
  }

  // Advance cursor
  const maxTs = Math.max(...rows.map(r => r.timestamp));
  setSystemState('trade_export_cursor', String(maxTs));

  log.info({ exported: rows.length, files: writtenFiles.length, maxTs }, 'Trade export complete');

  // Git: stage + commit first (avoids "unstaged changes" on pull --rebase), then sync + push
  try {
    const relFiles = writtenFiles.map(f => path.relative(REPO_ROOT, f));
    execSync(`cd "${REPO_ROOT}" && git add ${relFiles.map(f => `"${f}"`).join(' ')}`, { stdio: 'pipe' });
    execSync(
      `cd "${REPO_ROOT}" && git commit -m "data: trade export ${new Date().toISOString().slice(0, 10)} (+${rows.length} trades)"`,
      { stdio: 'pipe' }
    );
    execSync(`cd "${REPO_ROOT}" && git pull --rebase origin main`, { stdio: 'pipe', timeout: 30000 });
    execSync(`cd "${REPO_ROOT}" && git push origin main`, { stdio: 'pipe', timeout: 30000 });
    log.info({ files: relFiles }, 'Trade data pushed to git');
  } catch (err) {
    // Non-fatal: data is written locally, will retry next 30-min cycle
    log.warn({ err: err instanceof Error ? err.message : err }, 'Git push failed — data written locally, will retry');
  }

  return { exported: rows.length, files: writtenFiles };
}
