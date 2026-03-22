import {
  getHeartbeats,
  HeartbeatData,
  getDb,
  getSystemState,
  setSystemState,
  insertIncident,
  insertAgentDecision,
  getActiveChainNames,
  autoResumeExpiredPauses,
} from 'neroflash-shared';
import { sendTelegramMessage } from '../interface/telegram-bot';
import { runAlertWatcher } from './alert-watcher';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const EXPECTED_CHAINS = getActiveChainNames();
const STALE_THRESHOLD_S = 180; // 3 minutes — 3 missed heartbeats
const DEAD_MAN_THRESHOLD_S = 300; // 5 minutes — all scanners down

// ---------------------------------------------------------------------------
// Module-level state (avoids repeated alerts)
// ---------------------------------------------------------------------------

const alertedStaleChains = new Set<string>();
let deadManAlerted = false;
const alertedBrainDegradedChains = new Set<string>();
const alertedBrainMissingChains = new Set<string>();
const lastBrainReviewSeen = new Map<string, number>();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function formatUptime(seconds: number): string {
  return formatDuration(seconds);
}

function now(): number {
  return Math.floor(Date.now() / 1000);
}

interface BrainHealthState {
  chain: string;
  mode: 'shadow' | 'paper' | 'live';
  policyVersion: string;
  lastReviewAt: number;
  regime: string;
  degraded: boolean;
  activeQuarantines: number;
  routeDecisions24h: number;
  reviewIntervalMs: number;
  lastError?: string;
}

interface BrainReviewState {
  chain: string;
  reviewedAt: number;
  regime: string;
  activeQuarantines: number;
  newlyQuarantined: string[];
  recoveredFingerprints: string[];
  degradedRouteFamilies: string[];
  hotFingerprints: string[];
}

function parseBrainState<T>(value?: string): T | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 1. Scanner health check
// ---------------------------------------------------------------------------

export async function checkScannerHealth(): Promise<void> {
  const heartbeats = getHeartbeats();
  const heartbeatMap = new Map<string, HeartbeatData>(
    heartbeats.map((hb) => [hb.chain, hb]),
  );

  const currentTime = now();

  for (const chain of EXPECTED_CHAINS) {
    const hb = heartbeatMap.get(chain);

    if (!hb) {
      // No heartbeat record at all — treat as stale
      if (!alertedStaleChains.has(chain)) {
        alertedStaleChains.add(chain);
        await sendTelegramMessage(
          `🔴 CRITICAL · Scanner Down · ${chain}\n  No heartbeat · Pools: 0`,
        );
      }
      continue;
    }

    const ageSeconds = currentTime - hb.timestamp;
    const isStale = ageSeconds > STALE_THRESHOLD_S;
    const wasAlerted = alertedStaleChains.has(chain);

    if (isStale && !wasAlerted) {
      alertedStaleChains.add(chain);
      const timeAgo = formatDuration(ageSeconds);
      const uptimeStr = formatUptime(hb.uptimeSeconds);
      await sendTelegramMessage(
        `🔴 CRITICAL · Scanner Down · ${chain}\n  Last seen ${timeAgo} ago · ${hb.poolsCount} pools`,
      );
    } else if (!isStale && wasAlerted) {
      alertedStaleChains.delete(chain);
      const uptimeStr = formatUptime(hb.uptimeSeconds);
      await sendTelegramMessage(
        `✅ RECOVERED · Scanner · ${chain}\n  ${hb.poolsCount} pools · Up ${uptimeStr}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Dead-man alert
// ---------------------------------------------------------------------------

export async function checkPM2DeadMan(): Promise<void> {
  const heartbeats = getHeartbeats();
  const heartbeatMap = new Map<string, HeartbeatData>(
    heartbeats.map((hb) => [hb.chain, hb]),
  );

  const currentTime = now();

  const allStale = EXPECTED_CHAINS.every((chain) => {
    const hb = heartbeatMap.get(chain);
    if (!hb) return true;
    return currentTime - hb.timestamp > DEAD_MAN_THRESHOLD_S;
  });

  if (allStale && !deadManAlerted) {
    deadManAlerted = true;
    setSystemState('kill_switch', 'true');
    insertIncident({
      timestamp: Math.floor(Date.now() / 1000),
      severity: 'CRITICAL',
      category: 'dead_man',
      chain: null,
      summary: 'All scanners unresponsive 5+ min — kill switch engaged',
      detailsJson: '{}',
      autoAction: 'kill_switch',
      status: 'open',
    });
    await sendTelegramMessage(
      `🔴 DEAD MAN · All Scanners\n  No heartbeat 5+ min\n  Kill switch AUTO-ENGAGED\n  Use /unkill then /resume after investigation`,
    );
  } else if (!allStale && deadManAlerted) {
    // At least one scanner has recovered — reset the flag
    deadManAlerted = false;
  }
}

// ---------------------------------------------------------------------------
// 2b. Probability brain health
// ---------------------------------------------------------------------------

export async function checkProbabilityBrainHealth(): Promise<void> {
  for (const chain of EXPECTED_CHAINS) {
    const state = parseBrainState<BrainHealthState>(getSystemState(`brain_health_${chain}`));
    if (!state) {
      if (!alertedBrainMissingChains.has(chain)) {
        alertedBrainMissingChains.add(chain);
        await sendTelegramMessage(
          `⚠️ WARNING · Brain Missing · ${chain}\n  No brain state in DB`
        );
      }
      continue;
    }

    alertedBrainMissingChains.delete(chain);
    const wasAlerted = alertedBrainDegradedChains.has(chain);
    if (state.degraded && !wasAlerted) {
      alertedBrainDegradedChains.add(chain);
      await sendTelegramMessage(
        `⚠️ WARNING · Brain Degraded · ${chain}\n  ${state.regime} · ${state.activeQuarantines} quarantines · ${state.routeDecisions24h} decisions/24h`
      );
    } else if (!state.degraded && wasAlerted) {
      alertedBrainDegradedChains.delete(chain);
      await sendTelegramMessage(
        `✅ RECOVERED · Brain · ${chain}\n  ${state.regime} · ${state.activeQuarantines} quarantines`
      );
    }
  }
}

export async function checkProbabilityBrainQuarantines(): Promise<void> {
  for (const chain of EXPECTED_CHAINS) {
    const review = parseBrainState<BrainReviewState>(getSystemState(`brain_review_${chain}`));
    if (!review) continue;
    const lastSeen = lastBrainReviewSeen.get(chain) || 0;
    if (review.reviewedAt <= lastSeen) continue;
    lastBrainReviewSeen.set(chain, review.reviewedAt);

    if (review.newlyQuarantined.length > 0) {
      await sendTelegramMessage(
        `⚠️ WARNING · Quarantine Spike · ${chain}\n  ${review.newlyQuarantined.length} new · ${review.activeQuarantines} total`
      );
    }

    if (review.recoveredFingerprints.length > 0) {
      await sendTelegramMessage(
        `✅ Quarantine Cleared · ${chain}\n  ${review.recoveredFingerprints.length} recovered`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Graduation alerts
// ---------------------------------------------------------------------------

const GRADUATION_MILESTONES = [25, 45, 50] as const;
type Milestone = (typeof GRADUATION_MILESTONES)[number];

function milestoneMessage(
  milestone: Milestone,
  id: number,
  chain: string,
  reps: number,
  wr: number,
): string {
  const wrStr = wr.toFixed(1);
  switch (milestone) {
    case 25:
      return `🏁 [${chain}] Pair #${id} halfway — ${reps}/50 reps, ${wrStr}% win rate`;
    case 45:
      return `⚡ [${chain}] Pair #${id} almost graduated — ${reps}/50 reps, ${wrStr}% win rate`;
    case 50:
      return `🎓 [${chain}] Pair #${id} GRADUATED — ${reps} reps, ${wrStr}% win rate. Ready for live.\nUse /golive ${id} when ready.`;
  }
}

export async function checkGraduationProgress(): Promise<void> {
  // Query directly with snake_case columns to avoid camelCase mapping issues
  const db = getDb();
  const paperPairs = db.prepare(
    "SELECT id, chain, total_reps, win_rate_48h FROM pairs WHERE status = 'paper'"
  ).all() as { id: number; chain: string; total_reps: number; win_rate_48h: number }[];

  for (const pair of paperPairs) {
    const id = pair.id;
    const reps = pair.total_reps;
    const wr = pair.win_rate_48h * 100;
    const chain = pair.chain;

    for (const milestone of GRADUATION_MILESTONES) {
      if (reps < milestone) continue;

      const stateKey = `grad_alert_${id}_${milestone}`;
      const alreadySent = getSystemState(stateKey);
      if (alreadySent) continue;

      // Mark as sent before sending, to avoid duplicate sends on error retry
      setSystemState(stateKey, '1');

      const message = milestoneMessage(milestone, id, chain, reps, wr);
      await sendTelegramMessage(message);
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Combined runner
// ---------------------------------------------------------------------------

async function checkAutoResumePauses(): Promise<void> {
  const resumed = autoResumeExpiredPauses();
  for (const chain of resumed) {
    insertAgentDecision({
      timestamp: Math.floor(Date.now() / 1000),
      decision: 'AUTO_RESUME',
      pairId: null,
      chain,
      reasoning: 'Pause TTL expired — auto-resumed',
      oldValue: 'paused',
      newValue: 'running'
    });
    await sendTelegramMessage(`⏰ Auto-resumed: ${chain}\nPause TTL expired.`);
  }
}

export async function runHealthMonitor(): Promise<void> {
  await Promise.allSettled([
    checkScannerHealth(),
    checkPM2DeadMan(),
    checkProbabilityBrainHealth(),
    checkProbabilityBrainQuarantines(),
    checkGraduationProgress(),
    runAlertWatcher(),
    checkAutoResumePauses(),
  ]);
}
