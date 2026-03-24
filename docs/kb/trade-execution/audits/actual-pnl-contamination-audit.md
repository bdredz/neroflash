# actualPnl Contamination Audit
Status: passed
Owner: operator
Last Updated: 2026-03-23
Scope: Every consumer of actualPnl — whether remediated — proof links
Stage: cross-stage
Source of Truth: repo code | docs/status/2026-03-23-actualPnl-contamination-audit.md
Linked Evidence:
- docs/status/2026-03-23-actualPnl-contamination-audit.md

## Decision / Purpose
Map every downstream consumer of actualPnl and ensure none treats paper synthetic values as realized truth.

## Procedure
1. Searched all files for `actual_pnl` and `actualPnl` references
2. Classified each as SAFE, CONTAMINATED, or NOW SAFE
3. Applied surgical fixes to contaminated consumers
4. Added regression tests

## Evidence

### Remediation Applied
1. `route-processor.ts:401` — paper actualPnl = 0 (was profitabilityNetPnl)
2. `telegram-bot.ts:182-188,244-248` — added live status filters
3. `trade-ops-auditor.ts:103-110` — regression check: detects actual_pnl != 0 as leakage
4. `trade-ops-auditor.ts:175-181` — drift uses simulated_executable_pnl
5. `db.ts:854,859,862` — fingerprint stats: explicit final_action = 'accept_live' filter

### Regression Tests
- `scanner/src/runtime/zero-trust-pnl.test.ts` — 7 tests, all passing

## Result
PASSED — all consumers remediated or verified safe.

## Open Risks
- Historical data in DB still contains nonzero paper actualPnl from before this fix. Not harmful (queries filter correctly) but noteworthy.

## Next Action
None — audit complete. Monitor via regression tests.
