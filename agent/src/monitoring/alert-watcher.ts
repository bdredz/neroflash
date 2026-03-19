import { sendTelegramMessage } from '../interface/telegram-bot';
import { parseBrainHealth, parseBrainReview } from './brain-health-types';
import { parseScannerHealth } from './scanner-health-types';

// ---------------------------------------------------------------------------
// Proactive alert watcher
//
// Reads scanner_health_{chain} from system_state every tick (called from
// health-monitor at 60s interval) and fires Telegram alerts for degraded
// conditions. Deduplicates: fires once on trigger, clears on recovery.
// ---------------------------------------------------------------------------

const EXPECTED_CHAINS = ['base', 'arbitrum', 'zksync'] as const;
const TX_BUILD_FAIL_THRESHOLD = 5;

// Deduplication: chain -> set of currently-active condition keys
const activeAlerts = new Map<string, Set<string>>();

// Track previous tx_build_failed counts for delta detection
const prevTxBuildFailCounts = new Map<string, number>();

type AlertCondition =
  | 'price_unhealthy'
  | 'stuck_loop'
  | 'rpc_degraded'
  | 'db_write_failed'
  | 'tx_build_failures'
  | 'brain_degraded'
  | 'brain_quarantine';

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
  recoveryMsg: string,
): Promise<void> {
  const alerts = getChainAlerts(chain);
  const wasAlerted = alerts.has(condition);

  if (isTriggered && !wasAlerted) {
    alerts.add(condition);
    await sendTelegramMessage(alertMsg);
  } else if (!isTriggered && wasAlerted) {
    alerts.delete(condition);
    await sendTelegramMessage(recoveryMsg);
  }
}

// ---------------------------------------------------------------------------
// Main loop — called from health-monitor every 60s
// ---------------------------------------------------------------------------

export async function runAlertWatcher(): Promise<void> {
  for (const chain of EXPECTED_CHAINS) {
    const health = parseScannerHealth(chain);
    if (!health) continue;

    // 1. Price feed unhealthy
    await checkCondition(
      chain,
      'price_unhealthy',
      health.price?.healthy === false,
      `🔴 *Price Feed Unhealthy: ${chain}*\n` +
        `Source: ${health.price?.source ?? 'unknown'}\n` +
        `Confidence: ${health.price?.confidence ?? 'unknown'}\n` +
        `Reason: ${health.price?.reason ?? 'degraded'}`,
      `✅ *Price Feed Recovered: ${chain}*`,
    );

    // 2. Stuck loop (no pool updates for 5+ min)
    await checkCondition(
      chain,
      'stuck_loop',
      health.stuckLoop === true,
      `🔴 *Stuck Loop: ${chain}*\n` +
        `No pool updates for 5+ minutes.\n` +
        `WS connected: ${health.websocket?.connected ?? 'unknown'}\n` +
        `Watched pools: ${health.websocket?.watchedPools ?? 0}`,
      `✅ *Loop Recovered: ${chain}*\nPool updates resumed.`,
    );

    // 3. RPC degraded (using fallback)
    await checkCondition(
      chain,
      'rpc_degraded',
      health.rpc?.healthy === false,
      `🟡 *RPC Degraded: ${chain}*\n` +
        `Using fallback RPC.\n` +
        `Latency: ${health.rpc?.lastLatencyMs ?? '?'}ms`,
      `✅ *RPC Recovered: ${chain}*\nPrimary RPC restored.`,
    );

    // 4. DB write failures
    await checkCondition(
      chain,
      'db_write_failed',
      health.dbWrite?.healthy === false,
      `🔴 *DB Write Failed: ${chain}*\n` +
        `Error: ${health.dbWrite?.lastError ?? 'unknown'}`,
      `✅ *DB Writes Recovered: ${chain}*`,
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
      `🟡 *Tx Build Failures: ${chain}*\n` +
        `${delta} failures in last interval.\n` +
        `Total: ${currentCount}`,
      // Recovery: fires when delta drops below threshold next tick
      `✅ *Tx Build Stabilized: ${chain}*`,
    );

    const brainHealth = parseBrainHealth(chain);
    await checkCondition(
      chain,
      'brain_degraded',
      brainHealth?.degraded === true,
      `🟡 *Probability Brain Degraded: ${chain}*\n` +
        `Regime: ${brainHealth?.regime ?? 'unknown'}\n` +
        `Active quarantines: ${brainHealth?.activeQuarantines ?? 0}`,
      `✅ *Probability Brain Recovered: ${chain}*`,
    );

    const brainReview = parseBrainReview(chain);
    await checkCondition(
      chain,
      'brain_quarantine',
      (brainReview?.newlyQuarantined.length ?? 0) > 0,
      `🟡 *New Fingerprint Quarantine: ${chain}*\n` +
        `${brainReview?.newlyQuarantined.slice(0, 3).join('\n') ?? ''}`,
      `✅ *No New Fingerprint Quarantines: ${chain}*`,
    );
  }
}
