# Stage 2 Live Micro-Size Runbook
Status: draft
Owner: operator
Last Updated: 2026-03-23
Scope: How to run and monitor Stage 2 live micro-size execution
Stage: stage-2-live
Source of Truth: zero-trust-e2e-trade-execution-plan.md

## Preconditions
- Stage 1 exit file marked `passed`
- All Stage 1 gate requirements met (see milestones/stage-1-exit.md)

## Procedure
1. Verify Stage 1 exit is `passed`
2. Switch one chain to live mode using scanner-ops.md
3. Monitor live metrics
4. Record evidence after each session
5. Immediate rollback to paper-only on any guardrail violation

## Operational Constraints
- One approved route family at a time
- One chain at a time (if needed for risk control)
- Micro-size only
- All live submissions must pass the submit gate

## Live Evidence Requirements
- 50 live trades = early signal
- 100 live trades = first credible proof
- 200 live trades = scale decision territory

## What to Monitor
- Submitted trade count
- Confirmed trade count
- Realized net by day
- Realized EV by route family
- Unknown revert cluster
- Quote age distribution
- Block drift distribution
- Live submit gate reject reasons
- Realized metrics cleanly separated from paper

## Exit Criteria
See milestones/stage-2-exit.md

## Open Risks
- Depends on Stage 1 completion
- Gas cost volatility could affect realized net

## Next Action
Complete Stage 1 first
