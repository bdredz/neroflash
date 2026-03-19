# GEMINI_SUPPORT_ASSIGNMENT.md

You are in a support role, not the primary owner. The critical scanner path remains with Codex. Your purpose is to accelerate operator visibility and paper-data usefulness without changing scanner-core architecture.

Read first:
- `MEMORY.md`
- `NEROFLASH_ELITE_IMPLEMENTATION_PLAN.md`
- `NEROFLASH_STATUS.md`
- current `agent/` code
- current `shared/` DB and types
- current Telegram integration

---

## Mission

Support the production-faithful paper-trading milestone by improving observability, operator visibility, and KPI surfaces.

Do not redesign the scanner core. Do not introduce speculative abstractions. Do not change route math unless Codex explicitly delegates a narrow piece.

---

## Your scope

### 1. Alerting and operator visibility
Extend Telegram / operator-facing output for:
- price feed stale
- heartbeat missing
- no pool updates
- repeated tx-build failures
- DB write failures
- RPC degradation
- scanner restart loops
- system paused / resumed

### 2. Paper-quality KPI surfaces
Add reporting for:
- opportunities detected
- opportunities rejected
- rejection reason distribution
- paper accepted count
- avg detection latency
- avg price age
- websocket reconnect count
- feed-health summary

### 3. DB/query support
If needed, add or extend read/query helpers to support:
- route-decision summaries
- rejection counts
- feed-health snapshots
- daily operational summaries

Keep schema changes conservative and coordinated with Codex if shared tables are affected.

### 4. Daily summary improvement
Daily summary should help an operator answer:
- was the system healthy?
- was it seeing opportunities?
- why were routes rejected?
- which route classes/pairs looked best?
- what degraded, if anything?

---

## Constraints

- Preserve strict typing
- Preserve safe defaults
- Do not add noisy alert spam
- Prefer structured, concise summaries
- Coordinate any shared type/schema changes cleanly
- No scanner-core redesigns

---

## Handoff expectations

When you complete a support phase:
- summarize exactly what changed
- note any schema/env impacts
- provide verification notes
- update `NEROFLASH_STATUS.md` if you are asked to or if your workflow includes it
