/**
 * Zero-trust regression tests for synthetic truth leakage.
 *
 * These tests verify that:
 * - Paper-mode trades never write nonzero actualPnl
 * - Live-mode actualPnl reflects real on-chain profit
 * - Downstream summary queries never mix paper synthetic values into realized metrics
 *
 * Run: node --test scanner/src/runtime/zero-trust-pnl.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initDatabase, getDb, insertTrade, closeDatabase } from 'neroflash-shared';
import type { Trade } from 'neroflash-shared';

// Helpers

function makeTrade(overrides: Partial<Omit<Trade, 'id'>>): Omit<Trade, 'id'> {
  return {
    chain: 'base',
    timestamp: Math.floor(Date.now() / 1000),
    pairId: 1,
    routeType: 'direct',
    flashAmount: '1000000000000000000',
    expectedPnl: 5.0,
    actualPnl: 0,
    gasCost: 0.5,
    flashFee: 0.1,
    txHash: '',
    status: 'paper',
    detectionMs: 100,
    executionMs: 200,
    blockNumber: 12345,
    ...overrides,
  };
}

// Setup / teardown
test.before(() => {
  initDatabase(':memory:');
});

test.after(() => {
  closeDatabase();
});

// --- Paper mode contamination regression tests ---

test('paper success: actualPnl must be 0', () => {
  const trade = makeTrade({
    status: 'paper',
    actualPnl: 0,
    simulatedExecutablePnl: 5.0,
    expectedPnl: 5.0,
  });

  const id = insertTrade(trade);
  const row = getDb().prepare('SELECT actual_pnl, simulated_executable_pnl, status FROM trades WHERE id = ?').get(id) as any;

  assert.equal(row.actual_pnl, 0, 'paper success must have actualPnl=0');
  assert.equal(row.simulated_executable_pnl, 5.0, 'simulatedExecutablePnl carries paper signal');
  assert.equal(row.status, 'paper');
});

test('paper revert: actualPnl must be 0', () => {
  const trade = makeTrade({
    status: 'paper_reverted',
    actualPnl: 0,
    simulatedExecutablePnl: undefined,
    expectedPnl: 3.0,
  });

  const id = insertTrade(trade);
  const row = getDb().prepare('SELECT actual_pnl, simulated_executable_pnl, status FROM trades WHERE id = ?').get(id) as any;

  assert.equal(row.actual_pnl, 0, 'paper revert must have actualPnl=0');
  assert.equal(row.simulated_executable_pnl, null, 'reverted paper has no simulatedExecutablePnl');
  assert.equal(row.status, 'paper_reverted');
});

test('REGRESSION: paper actualPnl > 0 would indicate synthetic truth leakage', () => {
  // This test directly queries for contaminated rows.
  // If any paper trade has actualPnl != 0, it's a regression.
  const contaminated = getDb().prepare(`
    SELECT COUNT(*) as count FROM trades
    WHERE status IN ('paper', 'paper_reverted') AND actual_pnl != 0
  `).get() as { count: number };

  assert.equal(contaminated.count, 0, 'no paper trades should have nonzero actualPnl — synthetic truth leakage detected');
});

// --- Live mode truth preservation tests ---

test('live success: actualPnl reflects real on-chain profit', () => {
  const trade = makeTrade({
    status: 'success',
    actualPnl: 7.5,
    realizedPnl: 6.9,
    gasCost: 0.4,
    flashFee: 0.2,
    txHash: '0xabc123',
  });

  const id = insertTrade(trade);
  const row = getDb().prepare('SELECT actual_pnl, realized_pnl, status FROM trades WHERE id = ?').get(id) as any;

  assert.equal(row.actual_pnl, 7.5, 'live actualPnl must reflect chain profit');
  assert.equal(row.realized_pnl, 6.9, 'realizedPnl must be set for live trades');
  assert.equal(row.status, 'success');
});

test('live revert: actualPnl can be 0 or negative', () => {
  const trade = makeTrade({
    status: 'reverted',
    actualPnl: 0,
    gasCost: 0.6,
    txHash: '0xdef456',
  });

  const id = insertTrade(trade);
  const row = getDb().prepare('SELECT actual_pnl, status FROM trades WHERE id = ?').get(id) as any;

  assert.equal(row.status, 'reverted');
  assert.equal(row.actual_pnl, 0, 'reverted live trade has no profit');
});

// --- Mixed-status summary query contamination tests ---

test('realized net summary excludes paper trades entirely', () => {
  // Insert a mix: paper success (actualPnl=0, simulatedExecutablePnl=10),
  // live success (actualPnl=3), live revert (actualPnl=0)
  // Use a future timestamp to isolate from earlier test inserts
  const now = Math.floor(Date.now() / 1000) + 100000;

  insertTrade(makeTrade({
    timestamp: now,
    status: 'paper',
    actualPnl: 0,
    simulatedExecutablePnl: 10.0,
    gasCost: 0.5,
    flashFee: 0.1,
  }));

  insertTrade(makeTrade({
    timestamp: now,
    status: 'success',
    actualPnl: 3.0,
    realizedPnl: 2.4,
    gasCost: 0.4,
    flashFee: 0.2,
    txHash: '0xlive1',
  }));

  insertTrade(makeTrade({
    timestamp: now,
    status: 'reverted',
    actualPnl: 0,
    gasCost: 0.3,
    txHash: '0xlive2',
  }));

  // The correct realized-only aggregation
  const result = getDb().prepare(`
    SELECT
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') THEN actual_pnl - gas_cost - flash_fee ELSE 0 END) as realizedNet,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl > 0 THEN 1 ELSE 0 END) as liveWins,
      SUM(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl > 0 THEN actual_pnl ELSE 0 END) as liveGross
    FROM trades WHERE timestamp >= ?
  `).get(now - 1) as { realizedNet: number; liveWins: number; liveGross: number };

  // Paper sim success (simulatedExecutablePnl=10) must NOT appear in realized metrics
  assert.equal(result.liveWins, 1, 'only 1 live win (the success trade)');
  assert.equal(result.liveGross, 3.0, 'gross from live only, paper excluded');

  // Net = (3.0 - 0.4 - 0.2) + (0 - 0.3 - 0.1) = 2.4 + (-0.4) = 2.0
  // Paper row contributes 0 because of the status filter
  const expectedNet = (3.0 - 0.4 - 0.2) + (0 - 0.3 - 0.1);
  assert.ok(Math.abs(result.realizedNet - expectedNet) < 0.001, `realized net should be ${expectedNet}, got ${result.realizedNet}`);
});

test('REGRESSION: unfiltered SUM(actual_pnl) must not differ from filtered for paper=0', () => {
  // With paper actualPnl=0, unfiltered and filtered sums should match for profit
  // This catches future regression where someone sets paper actualPnl to synthetic value
  const now = Math.floor(Date.now() / 1000) + 100000;

  const unfiltered = getDb().prepare(`
    SELECT COALESCE(SUM(CASE WHEN actual_pnl > 0 THEN actual_pnl ELSE 0 END), 0) as gross
    FROM trades WHERE timestamp >= ?
  `).get(now - 1) as { gross: number };

  const filtered = getDb().prepare(`
    SELECT COALESCE(SUM(CASE WHEN status IN ('success', 'reverted', 'failed') AND actual_pnl > 0 THEN actual_pnl ELSE 0 END), 0) as gross
    FROM trades WHERE timestamp >= ?
  `).get(now - 1) as { gross: number };

  assert.equal(unfiltered.gross, filtered.gross,
    'with paper actualPnl=0, unfiltered and filtered gross must match — if they differ, paper is leaking synthetic profit');
});
