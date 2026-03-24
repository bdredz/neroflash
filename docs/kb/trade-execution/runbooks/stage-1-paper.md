# Stage 1 Paper Execution Runbook
Status: active
Owner: operator
Last Updated: 2026-03-23
Scope: How to run and monitor Stage 1 paper execution
Stage: stage-1-paper
Source of Truth: zero-trust-e2e-trade-execution-plan.md

## Preconditions
- Phase A contamination removal completed
- Regression tests passing
- KB protocol installed
- Scanner builds clean

## Procedure
1. Follow scanner-ops.md to start paper scanners
2. Run for minimum duration to collect 200+ candidates
3. Monitor metrics listed below
4. Record evidence after each session

## What to Monitor
- Quote provenance counts (native vs heuristic)
- Stale quote rejection rate
- Block-drift rejection rate
- Submit/build rejection reasons
- Decoded revert reason distribution
- Size band chosen by route family
- Contract cap rejects
- Paper sim pass rate
- Unknown revert cluster count
- Route family scope (must be V1 only)

## Evidence to Record (per run)
- Start/stop time
- Commit SHA
- Scanner command used
- Chain(s) active
- Candidate count
- Sim pass count
- Revert reason histogram
- Stale rejection count
- Contract-cap rejection count
- Heuristic quote leakage count (must be 0)
- Sample log excerpts

## Exit Criteria
See milestones/stage-1-exit.md

## Open Risks
- Insufficient candidates if pool activity is low
- Unknown revert clusters may require HITL

## Next Action
Begin paper runs after Node C2 locks V1 scope
