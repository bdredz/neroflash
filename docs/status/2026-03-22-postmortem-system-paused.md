# Post-Mortem: 58-Hour System Pause (2026-03-20 → 2026-03-22)

**Status:** Resolved
**Severity:** P1 — Complete data collection halt during critical paper trade phase
**Duration:** 58 hours 15 minutes (2026-03-20 04:13 UTC → 2026-03-22 14:28 UTC)

---

## Summary

On 2026-03-20 at 04:13 UTC, the operator ran `/pause` in Telegram, setting `system_paused=true` in the `system_state` table. The system was never resumed. For 58 hours, both Base and Arbitrum scanners silently discarded all route evaluations with no log output, no alert, and no visible degradation in process health. The pause coincided exactly with the start of the critical paper trade collection phase following Base contract deployment, resulting in zero trades collected during that window.

---

## Timeline

| Time (UTC) | Event |
|---|---|
| 2026-03-20 04:13 | Operator runs `/pause` in Telegram. `system_state` row `system_paused` set to `'true'`. |
| 2026-03-20 04:13+ | All calls to `evaluateRoutes()` on Base and Arbitrum return immediately at line 99 check. No price fetches. No route scans. No trades. |
| 2026-03-20 04:13+ | PM2 reports both scanner processes "online". WebSocket connections active. Pool events received. Heartbeats written. Surface health: normal. |
| 2026-03-22 (morning) | Base contract deployment confirmed. Paper trade collection phase begins — or so the operator believes. |
| 2026-03-22 14:28 | Operator runs `/audit` in Telegram. Command reports "no price feed" and "0 trades". Operator investigates. |
| 2026-03-22 14:28+ | Investigation chain: `/audit` → price null in DB → `recordPrice` never called → `evaluateRoutes` never runs → `system_paused=true` confirmed. |
| 2026-03-22 14:28 | Fix applied: `UPDATE system_state SET value = 'false' WHERE key = 'system_paused'`. Scanners immediately resume route evaluation. |

---

## Root Cause

`evaluateRoutes()` in `scanner/src/index.ts` at line 99 checks:

```typescript
if (getSystemState("system_paused") === "true") return;
```

This guard is correct in intent. The failure is in its execution: the return is **silent**. No log line is emitted. No counter is incremented. No alert is fired. The function returns as if it had nothing to do, indistinguishable from a quiet market period.

The full causal chain:

1. `system_paused=true` set at 04:13 UTC
2. Every subsequent call to `evaluateRoutes()` returns at line 99
3. `recordPrice()` is never reached → no price rows written to DB
4. Route scanning never runs → no paper trades generated
5. PM2 process health unaffected — scanner loop continues, WebSockets live, heartbeats written
6. No log differentiation between "paused" and "running" — both look identical from the outside
7. 58 hours elapse before `/audit` surfaces the data gap

The pause state persisting indefinitely is a secondary failure. There was no TTL, no reminder, no auto-resume, and no visibility into active pause state from any monitoring surface other than a direct DB query.

---

## Impact

- **Data loss:** 58 hours of paper trade data on Base and Arbitrum — zero trades collected
- **Critical window affected:** The entire post-deployment paper trade collection phase for the Base contract was consumed by the pause
- **Contract go-live delay:** Paper mode requires a validated trade sample before live mode can be enabled. That clock did not start until 2026-03-22 14:28
- **Chains affected:** Base (primary, newly deployed), Arbitrum
- **Chains unaffected:** ZkSync (disabled by config flag, not paused)

---

## Why It Wasn't Caught

This is the real failure. The pause mechanism was invisible by design.

**No logging on pause return.** The silent `return` at line 99 produced no output. Log streams showed scanner loop activity (WebSocket events, heartbeat writes) but nothing indicating route evaluation was being suppressed. A paused scanner and a healthy scanner produced identical logs.

**PM2 health checks are process-level, not function-level.** "Online" means the Node process is running. It does not mean `evaluateRoutes()` is doing work. These are not the same thing and the monitoring stack did not distinguish them.

**No pause state surfaced in dashboards or alerts.** There was no Telegram command that showed "system is currently paused" unprompted. The `/audit` command surfaced the symptom (0 trades, no price) but not the cause directly — root cause required manual trace.

**No TTL or auto-resume on pause.** The pause was designed as a persistent toggle. Once set, it remained set indefinitely until manually cleared. There was no expiry, no reminder, and no dead man's switch for pause state.

**Detection relied on operator intuition.** The gap was caught because the operator ran `/audit` and noticed anomalous output. There was no automated alert that would have fired on "0 trades in last N hours" or "evaluateRoutes called but no work done."

---

## Corrective Actions

Three items are being implemented as a direct result of this incident:

**1. Post-mortem documentation (this document)**
Establishes the incident record, causal chain, and corrective action set. Basis for preventing recurrence.

**2. Deploy verification script**
A post-deploy health check that validates not just process state (PM2 online) but functional state: price rows written in the last N minutes, trades being evaluated, system_paused=false. Verification must confirm the scanner is working, not merely running.

**3. Elite pause system overhaul**
Replace the current persistent toggle with a hardened pause mechanism:
- Emit a log line on every suppressed `evaluateRoutes()` call (e.g., `"route evaluation suppressed: system_paused"`)
- Surface active pause state in `/status` and `/audit` Telegram output
- Add TTL or auto-resume with configurable timeout (e.g., pause expires after 2 hours unless explicitly extended)
- Trigger a Telegram alert if the system has been paused for more than 30 minutes
- Add a "0 evaluations in last 15 minutes" alert that fires regardless of pause state, catching both pause-related and other silent failures
