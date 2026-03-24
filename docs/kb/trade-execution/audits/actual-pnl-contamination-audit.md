# actualPnl Contamination Audit
Status: PASSED (Rev 3)
Owner: operator
Last Updated: 2026-03-24
Scope: Every consumer of actualPnl — whether remediated — proof links
Stage: cross-stage
Source of Truth: repo code

## Decision / Purpose
Map every downstream consumer of actualPnl and ensure none treats paper synthetic values as realized truth.

## PnL Field Contract (Enforced)

| Field | Paper Mode | Live Mode |
|---|---|---|
| `actual_pnl` | **Always 0** | On-chain gross profit (pre-fee, legacy) |
| `simulated_executable_pnl` | Paper success signal (sim-passed estimated net) | Not set |
| `realized_pnl` | Not set | `actual_pnl - gas_cost_realized - flash_fee_realized` (source of truth for live profitability) |

### Consumer Rules
- Win counts: live-only status filter, `actual_pnl > 0` for live, `simulated_executable_pnl > 0` for paper
- Net PnL / EV / milestone gating: `realized_pnl` only
- Paper analysis: `simulated_executable_pnl` only
- No COALESCE(realized_pnl, actual_pnl) without live-status hard filter
- `actual_pnl` is legacy gross live field — never a cross-mode truth bridge

## Procedure
1. Searched all files for `actual_pnl` and `actualPnl` references (77+ locations found)
2. Classified each as SAFE, CONTAMINATED, or NOW SAFE
3. Applied surgical fixes to contaminated consumers
4. Added regression tests (12 total)
5. Zero-trust re-verification: independent sweep of all 30+ runtime consumers confirmed CLEAN

## Rev 3 Remediation (2026-03-24)

### Consumers Fixed (6 missed by Rev 2 audit)
1. `kpi/engine.ts:67-68` — 48h pair stats: paper wins `actual_pnl > 0` → `simulated_executable_pnl > 0`; avgProfitPerWin split paper/live
2. `kpi/engine.ts:233` — Brain drift on route_decisions: unfiltered `actual_pnl` → filtered to `final_action = 'accept_live'` only
3. `kpi/engine.ts:330-331` — Calibration paper period: `actual_pnl > 0` → `simulated_executable_pnl > 0` for wins + avg profit
4. `trade-ops-auditor.ts:334` — Fingerprint perf: `actual_pnl > 0` (mixed) → split paper/live win count + net PnL
5. `data-auditor.ts:388-389` — Paper graduation: `actual_pnl > 0` → `simulated_executable_pnl > 0` for win rate + avg win
6. `snapshot-builder.ts:172` — Route type breakdown: `actual_pnl > 0` (mixed) → split paper/live win count

### COALESCE Guardrail Added
7. `snapshot-builder.ts:64` — Removed `COALESCE(realized_pnl, actual_pnl)` fallback; now uses `realized_pnl` directly + alerts if live success has NULL `realized_pnl`
8. `v1-quarantine.ts:38` — Removed `COALESCE(realized_pnl, actual_pnl)` fallback; now uses `realized_pnl` directly

### Rev 3 Regression Tests Added
- `REGRESSION: paper graduation query uses simulatedExecutablePnl not actualPnl`
- `REGRESSION: fingerprint perf query splits paper/live wins correctly`
- `ZERO-TRUST: live success with NULL realized_pnl is detectable`

## Rev 2 Remediation (2026-03-24)

### Consumers Fixed
1. `trade-ops-auditor.ts:236-238` — Paper wins: `actual_pnl > 0` → `simulated_executable_pnl > 0`; avgNetPnl split by status
2. `trade-ops-auditor.ts:300` — Pair promotion: `actual_pnl > 0` → status-aware split (simulated_executable_pnl for paper, actual_pnl for live)
3. `data-auditor.ts:114-117` — Unsimulated detection: removed `actual_pnl = 0` (always true for paper), now uses `block_number = 0` only
4. `snapshot-builder.ts:130` — avgActualPnl: added explicit `status IN ('success','reverted','failed')` filter

### Rev 1 Remediation (2026-03-23)
1. `route-processor.ts:401` — paper actualPnl = 0 (was profitabilityNetPnl)
2. `telegram-bot.ts:182-188,244-248` — added live status filters
3. `trade-ops-auditor.ts:103-110` — regression check: detects actual_pnl != 0 as leakage
4. `trade-ops-auditor.ts:175-181` — drift uses simulated_executable_pnl
5. `db.ts:854,859,862` — fingerprint stats: explicit final_action = 'accept_live' filter

### Verified Correct (No Change Needed)
- `route-processor.ts:443` — Brain outcome uses paper actualPnl=0 (correct)
- `trade-ops-auditor.ts:273` — PnL trajectory filtered to live statuses
- `db.ts:854-862` — getFingerprintStats24h filtered to `accept_live`
- `telegram-bot.ts` — 11 occurrences, all live-status-filtered or display-only
- `kpi/engine.ts:122,136,163,196` — All success-only filtered
- `anomaly-detector.ts:70` — success-only filtered
- `data-auditor.ts:403` — live-only filtered
- `trade-exporter.ts` — type definition + data transport only

### Regression Tests
- `scanner/src/runtime/zero-trust-pnl.test.ts` — **12 tests, all passing**
- Rev 1: paper actualPnl=0 enforcement (3 tests)
- Rev 2: consumer pattern + regression guards (3 tests)
- Rev 3: graduation, fingerprint split, NULL realized_pnl detection (3 tests)
- Cross-cutting: realized net exclusion, unfiltered sum equivalence, live trade handling (3 tests)

## Result
PASSED — all 30+ runtime consumers audited across 3 revisions. 14 consumers required fixes (5 Rev 1, 4 Rev 2, 5 Rev 3) + 2 COALESCE guardrails added + 1 NULL alert. All now use correct split fields with zero silent fallbacks.

## DB Verification (Production, 2026-03-24)
```sql
SELECT COUNT(*) FROM trades WHERE status IN ('paper','paper_reverted') AND actual_pnl != 0;
-- Result: 0 (all 6,768 paper trades clean)
```

## Open Risks
- Historical data prior to Rev 1 may contain nonzero paper actualPnl. Not harmful (queries now filter correctly).

## Next Action
None — audit complete. Monitor via regression tests + trade-ops-auditor CRITICAL check + snapshot-builder NULL realized_pnl alert.
