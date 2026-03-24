# actualPnl Zero-Trust Contamination Audit

> Date: 2026-03-23
> Purpose: Map every downstream consumer of `actualPnl`/`actual_pnl` for zero-trust decontamination.
> One question: Where does `actualPnl` flow, and does anything treat it as realized truth?

---

## Finding

`actualPnl` carries **simulated profit** in paper mode and **realized profit** in live mode. Any consumer that reads it without filtering by `status` gets contaminated truth. This violates Node 6.1 exit criteria.

---

## Downstream Consumer Map

### HIGH RISK — Mix paper + live as truth

| File | Lines | What it does | Contamination |
|------|-------|-------------|---------------|
| `agent/src/monitoring/snapshot-builder.ts` | 64 | `COALESCE(realized_pnl, actual_pnl)` for daily net | Falls back to synthetic |
| `agent/src/monitoring/snapshot-builder.ts` | 172 | Win counts: paper + live mixed | Inflates wins |
| `agent/src/monitoring/snapshot-builder.ts` | 228 | 7d PnL rollup includes paper sims | Fake profit |
| `agent/src/interface/telegram-bot.ts` | 182–188 | Win/loss counts mix statuses | Operator sees synthetic |
| `agent/src/interface/telegram-bot.ts` | 851–864 | Daily summary P&L | Paper included |
| `agent/src/interface/telegram-bot.ts` | 1205–1223 | Per-chain + platform-wide metrics | All mixed |
| `agent/src/interface/telegram-bot.ts` | 1273 | "Best trade" = `MAX(actual_pnl)` | May highlight a sim |

### MEDIUM RISK — Fallback or brain training

| File | Lines | What it does | Contamination |
|------|-------|-------------|---------------|
| `scanner/src/brain/probability-brain.ts` | 213 | `recordOutcome()` feeds actualPnl to brain | Trains on synthetic |
| `scanner/src/core/v1-quarantine.ts` | 38 | `COALESCE(realized_pnl, actual_pnl)` for EV | Legacy fallback |
| `agent/src/monitoring/trade-ops-auditor.ts` | 234, 328 | Route family perf, fingerprint grouping | Mixed statuses |
| `agent/src/decisions/anomaly-detector.ts` | 188 | Net PnL may include paper | Partial mix |
| `scanner/src/data/trade-logger.ts` | 16, 106 | Accepts + inserts actualPnl | No semantic validation |

### LOW RISK — Correctly isolated or display-only

| File | Lines | What it does | Status |
|------|-------|-------------|--------|
| `agent/src/kpi/engine.ts` | 67, 122, 136, 162, 195 | All filter `status = 'success'` | CLEAN |
| `agent/src/data/audit-log.ts` | 70 | Live-only filter | CLEAN |
| `agent/src/decisions/anomaly-detector.ts` | 70 | 30d trend, live-only | CLEAN |
| `agent/src/monitoring/trade-ops-auditor.ts` | 106 | Regression check (paper + actualPnl=0) | CORRECT guardrail |
| `agent/src/monitoring/trade-exporter.ts` | 88 | CSV export, no decision logic | Display only |

---

## Surgical Fix (Proposed)

1. `route-processor.ts`: paper sim success → `actualPnl = 0` (not profitabilityNetPnl)
2. `simulatedExecutablePnl` already carries the paper value — zero information loss
3. No schema change. No data migration. No historical data touched.

## Status

**COMPLETED** — 2026-03-23

### Remediation summary
1. `route-processor.ts:401` — paper `actualPnl` set to 0 unconditionally (A1)
2. `telegram-bot.ts:182-188,244-248` — `/trades` and `/stats` queries: added `status IN ('success','reverted','failed')` filters
3. `trade-ops-auditor.ts:103-110` — regression check flipped: now detects `actual_pnl != 0` as leakage
4. `trade-ops-auditor.ts:175-181` — drift check migrated from dead `actual_pnl` to `simulated_executable_pnl`
5. `db.ts:854,859,862` — fingerprint stats: wins/realized/drift now explicit `final_action = 'accept_live'` filter
6. Regression tests: `scanner/src/runtime/zero-trust-pnl.test.ts` — 7 tests covering all contamination vectors
