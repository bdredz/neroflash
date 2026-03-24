# Incident Response Runbook
Status: active
Owner: operator
Last Updated: 2026-03-23
Scope: Procedure for handling critical alerts and incidents
Stage: cross-stage
Source of Truth: zero-trust-e2e-trade-execution-plan.md

## Critical Alerts — Immediate Halt
Trigger immediate revert to paper-only:
- Live trade built from heuristic quote provenance
- Paper/live metric path uses synthetic truth as realized PnL
- Unknown revert reason cluster > 5% of failures
- Stale quote leakage into live submit path
- Block drift failures above baseline (unexplained)
- Contract-cap violation reaching tx build
- Realized net turns materially negative
- Route family outside V1 scope in live path

## Incident Procedure
1. **Halt**: `npm run stop` — stop all scanners immediately
2. **Assess**: Check logs for root cause
3. **Record**: Create incident file: `incidents/INC-YYYYMMDD-01-slug.md`
4. **Rollback**: Start paper-only: `npm run start:paper`
5. **Fix**: Apply surgical fix, run regression tests
6. **Verify**: Paper run to confirm fix
7. **Close**: Update incident file with fix commit SHA and evidence
8. **Resume**: Only return to live after HITL sign-off

## Warning Alerts — Investigate
- Stale quote rejection rising sharply
- Size ladder repeatedly choosing top band then underperforming
- Decoded SwapStepFailed cluster by one DEX family
- Quote latency degrading
- Block check failing intermittently
- DB write failures or missing evidence records

## Incident File Template
See decisions/ directory for the markdown template (library protocol header required).

## Open Risks
- Response time depends on operator availability
- Automated rollback not yet implemented

## Next Action
None — ready for use
