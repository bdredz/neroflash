import { sendTelegramMessage } from '../interface/telegram-bot';
import { parseBrainHealth, parseBrainReview } from './brain-health-types';
import { parseScannerHealth } from './scanner-health-types';
import { insertIncident, resolveIncidentsByCategory, getActiveChainNames, countRecentIncidentReopens, getDb } from 'neroflash-shared';

// ---------------------------------------------------------------------------
// Proactive alert watcher
//
// Reads scanner_health_{chain} from system_state every tick (called from
// health-monitor at 60s interval) and fires Telegram alerts for degraded
// conditions. Deduplicates: fires once on trigger, clears on recovery.
// ---------------------------------------------------------------------------

const EXPECTED_CHAINS = getActiveChainNames();
const TX_BUILD_FAIL_THRESHOLD = 5;
const STARTUP_GRACE_MS = 90_000; // suppress transient alerts for 90s after boot
const ESCALATION_REOPEN_THRESHOLD = 3; // re-opens in window → escalate to CRITICAL
const ESCALATION_WINDOW_S = 1800; // 30 minutes
const startupTime = Date.now();

// Deduplication: chain -> set of currently-active condition keys
const activeAlerts = new Map<string, Set<string>>();

// Track previous tx_build_failed counts for delta detection
const prevTxBuildFailCounts = new Map<string, number>();

const ZERO_TRADE_WINDOW_S = 1800; // 30 minutes with no trades = alert
const SIM_REVERT_RATE_THRESHOLD = 0.95; // >95% sim revert rate = alert

type AlertCondition =
  | 'price_unhealthy'
  | 'block_stale'
  | 'rpc_degraded'
  | 'db_write_failed'
  | 'tx_build_failures'
  | 'brain_degraded'
  | 'brain_quarantine'
  | 'zero_trades'
  | 'sim_revert_rate';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getChainAlerts(chain: string): Set<string> {
  let set = activeAlerts.get(chain);
  if (!set) {
    set = new Set();
    activeAlerts.set(chain, set);
  }
  return set;
}

async function checkCondition(
  chain: string,
  condition: AlertCondition,
  isTriggered: boolean,
  alertMsg: string,
  recoveryMsg: string | null,
  severity: 'CRITICAL' | 'WARNING',
  detailsJson: string,
): Promise<void> {
  const alerts = getChainAlerts(chain);
  const wasAlerted = alerts.has(condition);

  if (isTriggered && !wasAlerted) {
    alerts.add(condition);

    // Escalate if same condition keeps re-opening (persistent root cause)
    const reopens = countRecentIncidentReopens(condition, chain, ESCALATION_WINDOW_S);
    const effectiveSeverity = reopens >= ESCALATION_REOPEN_THRESHOLD ? 'CRITICAL' : severity;
    const effectiveMsg = reopens >= ESCALATION_REOPEN_THRESHOLD
      ? alertMsg.replace(/⚠️ WARNING/, '🔴 PERSISTENT') + `\n  Re-opened ${reopens}x in 30min — investigate root cause`
      : alertMsg;

    const incidentId = insertIncident({
      timestamp: Math.floor(Date.now() / 1000),
      severity: effectiveSeverity,
      category: condition,
      chain,
      summary: effectiveMsg.replace(/[*_`]/g, ''),
      detailsJson,
      autoAction: null,
      status: 'open',
    });
    await sendTelegramMessage(effectiveMsg, {
      category: 'incident',
      severity: effectiveSeverity,
      chain,
      incidentId,
    });
  } else if (!isTriggered && wasAlerted) {
    alerts.delete(condition);
    if (recoveryMsg !== null) {
      await sendTelegramMessage(recoveryMsg, { category: 'incident', severity: 'INFO', chain });
    }
    resolveIncidentsByCategory(condition, chain, 'auto-recovered');
  }
}

// ---------------------------------------------------------------------------
// Main loop — called from health-monitor every 60s
// ---------------------------------------------------------------------------

function isInStartupGrace(): boolean {
  return Date.now() - startupTime < STARTUP_GRACE_MS;
}

export async function runAlertWatcher(): Promise<void> {
  // Suppress transient alerts during startup (processes settling, state loading)
  if (isInStartupGrace()) return;

  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;

    // 1. Price feed unhealthy
    await checkCondition(
      chain,
      'price_unhealthy',
      health.price?.healthy === false,
      `⚠️ WARNING · Price Stale · ${chain}\n  ${health.price?.source ?? '?'} · ${health.price?.reason ?? 'unknown'}`,
      `✅ RECOVERED · Price Feed · ${chain}`,
      'WARNING',
      JSON.stringify(health),
    );

    // 2. Block stale (no new blocks from RPC for 5+ min — zombie scanner)
    await checkCondition(
      chain,
      'block_stale',
      health.blockStale === true,
      `🔴 CRITICAL · Scanner Zombie · ${chain}\n  No blocks from RPC 5+ min · Data pipeline dead`,
      `✅ RECOVERED · Block Feed · ${chain}`,
      'CRITICAL',
      JSON.stringify(health),
    );

    // 3. RPC degraded (using fallback)
    await checkCondition(
      chain,
      'rpc_degraded',
      health.rpc?.healthy === false,
      `⚠️ WARNING · RPC Fallback · ${chain}\n  Primary down · Latency ${health.rpc?.lastLatencyMs ?? '?'}ms`,
      `✅ RECOVERED · RPC Primary · ${chain}`,
      'WARNING',
      JSON.stringify(health),
    );

    // 4. DB write failures
    await checkCondition(
      chain,
      'db_write_failed',
      health.dbWrite?.healthy === false,
      `🔴 CRITICAL · DB Write Failed · ${chain}\n  ${health.dbWrite?.lastError ?? 'unknown'}`,
      `✅ RECOVERED · DB Writes · ${chain}`,
      'CRITICAL',
      JSON.stringify(health),
    );

    // 5. Repeated tx-build failures (delta since last check)
    const currentCount =
      health.routeStats?.rejectionReasons?.tx_build_failed ?? 0;
    const prevCount = prevTxBuildFailCounts.get(chain) ?? 0;
    const delta = currentCount - prevCount;
    prevTxBuildFailCounts.set(chain, currentCount);

    await checkCondition(
      chain,
      'tx_build_failures',
      delta >= TX_BUILD_FAIL_THRESHOLD,
      `⚠️ WARNING · Tx Build Failures · ${chain}\n  ${delta} new failures · ${currentCount} total`,
      `✅ RECOVERED · Tx Build · ${chain}`,
      'WARNING',
      JSON.stringify(health),
    );

    // 6. Brain degraded — suppressed in shadow/paper mode (expected behavior)
    const brainHealth = parseBrainHealth(chain);
    const brainIsLive = brainHealth?.mode === 'live';
    await checkCondition(
      chain,
      'brain_degraded',
      brainIsLive && brainHealth?.degraded === true,
      `⚠️ WARNING · Brain Degraded · ${chain}\n  Regime: ${brainHealth?.regime ?? '?'} · ${brainHealth?.activeQuarantines ?? 0} quarantines`,
      `✅ RECOVERED · Brain · ${chain}`,
      'WARNING',
      JSON.stringify(brainHealth),
    );

    // 7. Brain quarantine — suppressed in shadow/paper mode (expected behavior)
    const brainReview = parseBrainReview(chain);
    await checkCondition(
      chain,
      'brain_quarantine',
      brainIsLive && (brainReview?.newlyQuarantined.length ?? 0) > 0,
      `⚠️ WARNING · New Quarantines · ${chain}\n  ${brainReview?.newlyQuarantined?.length ?? 0} fingerprints quarantined`,
      null,
      'WARNING',
      JSON.stringify(brainReview),
    );

    // 8. Zero-trade detection — scanner is running but no trades being recorded
    const db = getDb();
    const now = Math.floor(Date.now() / 1000);
    const tradeCountRow = db.prepare(
      `SELECT COUNT(*) as count FROM trades WHERE chain = ? AND timestamp >= ?`
    ).get(chain, now - ZERO_TRADE_WINDOW_S) as { count: number };

    // Only alert if scanner is active (has health data) but no trades
    const routesDetected = health.routeStats?.detected ?? 0;
    await checkCondition(
      chain,
      'zero_trades',
      tradeCountRow.count === 0 && routesDetected > 0,
      `🔴 CRITICAL · Zero Trades · ${chain}\n  No trades recorded in ${ZERO_TRADE_WINDOW_S / 60}min · ${routesDetected} routes evaluated but none accepted`,
      `✅ RECOVERED · Trade Flow · ${chain}`,
      'CRITICAL',
      JSON.stringify({ tradeCount: tradeCountRow.count, routesDetected }),
    );

    // 9. Simulation revert rate — all sims failing = broken pipeline (not market conditions)
    const simStatsRow = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'paper_reverted' THEN 1 ELSE 0 END) as reverted
      FROM trades
      WHERE chain = ? AND status IN ('paper', 'paper_reverted') AND timestamp >= ?
    `).get(chain, now - ZERO_TRADE_WINDOW_S) as { total: number; reverted: number };

    const simRevertRate = simStatsRow.total > 0 ? simStatsRow.reverted / simStatsRow.total : 0;
    await checkCondition(
      chain,
      'sim_revert_rate',
      simStatsRow.total >= 10 && simRevertRate >= SIM_REVERT_RATE_THRESHOLD,
      `🔴 CRITICAL · Sim Revert Rate · ${chain}\n  ${(simRevertRate * 100).toFixed(0)}% of ${simStatsRow.total} simulations reverted · Likely systematic issue`,
      `✅ RECOVERED · Sim Health · ${chain}`,
      'CRITICAL',
      JSON.stringify({ total: simStatsRow.total, reverted: simStatsRow.reverted, rate: simRevertRate }),
    );
  }
}
