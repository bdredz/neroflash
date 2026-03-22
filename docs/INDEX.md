# NeroFlash Documentation Index

> Navigation map for agents and humans. Start here.
> Last updated: 2026-03-22

## How to use this index

Read this file first. It tells you where everything is. Each section links to one document. Read only what you need for your current task — don't load everything.

---

## 1. System Status (read first for any operational task)

| Document | Purpose | When to read |
|----------|---------|-------------|
| [status/SYSTEM_STATUS.md](status/SYSTEM_STATUS.md) | Current production state, what's working, what's broken, priority actions | Before any operational work |
| [status/2026-03-20-system-audit.md](status/2026-03-20-system-audit.md) | Full evidence-based audit: trade data, brain state, Telegram errors, temperature check | Understanding current system health end-to-end |
| [status/2026-03-20-log-review-report.md](status/2026-03-20-log-review-report.md) | Detailed log analysis with issue counts and root causes | Debugging production issues |
| [status/2026-03-20-full-data-report.md](status/2026-03-20-full-data-report.md) | Complete data archive report: all logs + DB exports analyzed | Full system data review |
| [status/2026-03-21-chatgpt-ops-brain-analysis.md](status/2026-03-21-chatgpt-ops-brain-analysis.md) | Evidence-based analysis of ChatGPT's Ops Brain proposal vs. repo reality | Evaluating observability architecture direction |
| [status/2026-03-22-postmortem-system-paused.md](status/2026-03-22-postmortem-system-paused.md) | Post-mortem: 58-hour system pause incident, root cause, corrective actions | Understanding what went wrong and preventive measures |

## 2. Specifications (read for understanding system design)

| Document | Purpose | When to read |
|----------|---------|-------------|
| [specs/PHASE_1_SPEC.md](specs/PHASE_1_SPEC.md) | Core system architecture: contract, scanner, agent, Telegram | Understanding how the system works |
| [specs/PHASE_2_SPEC.md](specs/PHASE_2_SPEC.md) | Scaling plan: CEX price feeds, V3 tick simulation, cross-rollup | Planning future features |
| [specs/PROBABILITY_BRAIN_SPEC.md](specs/PROBABILITY_BRAIN_SPEC.md) | Brain layer: fingerprinting, scoring, quarantine, review cycles | Understanding brain decisions |
| [specs/OPS_BRAIN_SPEC.md](specs/OPS_BRAIN_SPEC.md) | Ops Brain concept: control plane, MCP, tiered autonomy, merged imperatives | Planning observability/autonomy layer |
| [specs/nero_l2_arb_spec.docx](specs/nero_l2_arb_spec.docx) | Original product requirements document | Historical reference only |

## 3. Architecture Reference

| Document | Purpose | When to read |
|----------|---------|-------------|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Codebase map, module responsibilities, data flow, key patterns | Before modifying any module |
| [CHAINS.md](CHAINS.md) | Per-chain config: RPCs, DEXes, price feeds, transport modes | Adding chains or debugging chain-specific issues |
| [CONTRACTS.md](CONTRACTS.md) | Smart contract status, deployment addresses, env vars needed | Contract deployment or tx-builder work |

## 4. Active Plans

| Document | Purpose | Status |
|----------|---------|--------|
| *(none currently active)* | | |

## 5. Completed Plans

| Document | Completed | Summary |
|----------|-----------|---------|
| [plans/completed/2026-03-19-zksync-scanner-fix.md](plans/completed/2026-03-19-zksync-scanner-fix.md) | 2026-03-19 | HTTP polling for ZKsync (no eth_subscribe) |
| [plans/completed/2026-03-19-zksync-production-ready.md](plans/completed/2026-03-19-zksync-production-ready.md) | 2026-03-19 | Per-chain price staleness, cross-DEX pairs, polling stability |
| [plans/completed/2026-03-21-telegram-control-panel.md](plans/completed/2026-03-21-telegram-control-panel.md) | 2026-03-21 | Telegram overhaul: incidents table, dead man's switch, 6 new commands, trade alerts, hourly summary |

## 6. Archive (historical, do not read unless specifically needed)

| Directory | Contents |
|-----------|----------|
| [archive/agent-assignments/](archive/agent-assignments/) | Phase 1-3 agent assignment files (Codex, Gemini, Opus, Sonnet) |
| [archive/phase-3/](archive/phase-3/) | Phase 3 implementation plan and build prompts |
| [archive/logs/2026-03-20/](archive/logs/2026-03-20/) | Raw verbatim log files (8 files, 115 MB, 258K lines) |
| [archive/db-exports/2026-03-20/](archive/db-exports/2026-03-20/) | Full DB CSV exports (9 tables, 63K+ rows) |
| [archive/chatgpt-package/](archive/chatgpt-package/) | ChatGPT-ready data package with CSVs + analysis prompt |

---

## Directory Structure

```
docs/
  INDEX.md              ← You are here. Start point for all agents.
  ARCHITECTURE.md       ← Codebase map and module guide
  CHAINS.md             ← Per-chain configuration reference
  CONTRACTS.md          ← Smart contract deployment status
  specs/                ← System design documents (stable, rarely change)
  status/               ← Current production state (changes frequently)
  plans/
    active/             ← Implementation plans being executed now
    completed/          ← Finished plans (reference only)
  archive/              ← Historical docs, not relevant to current work
```

---

## Doc Library Protocol

> Rules for keeping this library clean, parseable, and useful. Follow these every time you create, move, or remove a doc.

### Naming Conventions

| Category | Pattern | Example |
|----------|---------|---------|
| Status reports | `YYYY-MM-DD-{topic}.md` | `2026-03-20-system-audit.md` |
| Plans (active) | `YYYY-MM-DD-{description}.md` | `2026-03-21-contract-deployment.md` |
| Specs | `{FEATURE}_SPEC.md` (screaming snake) | `PROBABILITY_BRAIN_SPEC.md` |
| Architecture refs | `{TOPIC}.md` (screaming snake) | `CHAINS.md`, `CONTRACTS.md` |

### Where things go

| Type | Directory | When to move |
|------|-----------|-------------|
| Living system state | `status/` | Changes frequently. Keep current, archive when superseded. |
| Active implementation plans | `plans/active/` | Move to `plans/completed/` when work is done. |
| System design docs | `specs/` | Rarely change. Only update when architecture changes. |
| Codebase-level references | `docs/` root | `ARCHITECTURE.md`, `CHAINS.md`, `CONTRACTS.md` |
| Outdated / historical | `archive/` | Anything no longer relevant to current work. |

### Housekeeping Rules

1. **Every new doc gets an INDEX.md entry.** No orphan files. If it's not linked here, it doesn't exist.
2. **Status reports stack, don't overwrite.** Each audit/report gets its own dated file. `SYSTEM_STATUS.md` is the rolling summary — keep it current.
3. **Plans move when done.** `plans/active/` → `plans/completed/` immediately after completion. Empty `active/` = clean state.
4. **Archive aggressively.** If a doc hasn't been referenced in 2+ weeks, move it to `archive/`. Less noise = faster parsing.
5. **Keep INDEX.md under 100 lines.** If it grows beyond that, you're over-documenting. Consolidate or archive.
6. **One purpose per doc.** A doc should answer one question. If it answers three, split it.
7. **Update `Last updated` timestamps.** Every doc header has a date. Update it when you edit the doc.
