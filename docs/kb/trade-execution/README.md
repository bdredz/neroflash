# Trade Execution Knowledge Base
Status: active
Owner: operator
Last Updated: 2026-03-23
Scope: Index of all runbooks, milestones, incidents, and evidence files for zero-trust trade execution
Stage: cross-stage
Source of Truth: repo code | this directory

## Purpose
Central index for the zero-trust trade execution KB. Every runbook, milestone, evidence file, and incident record lives under this directory.

## Structure
- `glossary.md` — field and concept definitions
- `metric-definitions.md` — PnL field semantics and usage rules
- `runbooks/` — operational procedures
  - `scanner-ops.md` — scanner start/stop/restart protocol
  - `stage-1-paper.md` — Stage 1 paper execution runbook
  - `stage-2-live-micro.md` — Stage 2 live micro-size runbook
  - `incident-response.md` — incident handling procedure
- `milestones/` — stage gate pass/fail records
  - `stage-1-exit.md`
  - `stage-2-exit.md`
  - `scale-gate.md`
- `evidence/` — per-run evidence files (YYYY-MM-DD-paper.md, YYYY-MM-DD-live.md)
- `decisions/` — decision records (DEC-YYYYMMDD-01-slug.md)
- `incidents/` — incident records (INC-YYYYMMDD-01-slug.md)
- `audits/` — contamination and provenance audits
  - `actual-pnl-contamination-audit.md`
  - `quote-provenance-audit.md`
  - `stale-rejection-audit.md`

## Open Risks
- KB structure is new; evidence files not yet populated
- Stage 1 paper run not yet executed

## Next Action
Populate runbooks and begin Stage 1 paper execution (Node C1)
