# NeroFlash — Agent Operating Instructions

> Read this every session. These rules override all defaults.
> This file is for Codex / OpenAI agents. See also: CLAUDE.md, GEMINI.md (identical rules).

## Imperatives

1. **Peak performance 24/7.** Money is NOT a limiter. Use Alchemy paid, premium services. Never free tiers. Never downgrade.
2. **Zero data gaps.** Scanners must never stop collecting. Every minute without data = loss.
3. **Deploy everything.** Code on main = code on VPS. Work isn't done until it's deployed and verified running.
4. **Don't defer.** If it aids performance today, do it today. No "future improvement" unless explicitly told to defer.
5. **Ask, don't assume.** Check codebase and docs before assuming a limitation. Ask for clarity.
6. **Visibility.** The operator must have absolute visibility into scanner status, pool health, data flow, and disruptions.

## Where to Start

```
docs/INDEX.md           → Navigation map for all documentation
docs/status/SYSTEM_STATUS.md → Current production state, active issues
docs/ARCHITECTURE.md    → Codebase map, module responsibilities, data flow
docs/CHAINS.md          → Per-chain config (RPCs, DEXes, price feeds)
docs/CONTRACTS.md       → Smart contract deployment status (P0 blocker)
```

Read `SYSTEM_STATUS.md` before any operational task. Read `ARCHITECTURE.md` before modifying code.

## Token Efficiency & Subagent Strategy

| Tier | Role | Use for |
|------|------|---------|
| **Small** (GPT-4o-mini) | Scout | File searches, log grep, quick lookups, status checks |
| **Mid** (GPT-4o / Codex) | Implementor | Feature code, bug fixes, tests, config changes |
| **Large** (o3 / Codex) | Architect | Planning, complex debugging, safety-critical review |

**Rules:**
- Parallelize independent tasks across subagents. Never serialize what can run concurrently.
- Use the smallest model that can handle the task correctly.
- Reserve large-model context for decisions that require full system understanding.
- Always verify subagent output before committing — trust but verify.
- Read `docs/INDEX.md` to find the right doc instead of scanning all files.

## Imperative Alignment Gate

> Before recommending any solution, metric, check, or change — pass through this gate.
> If any answer is "no" or unclear, stop and re-derive from imperatives.

1. **Imperative trace**: Which imperative does this serve? Name it explicitly.
2. **Elite performance test**: Does this drive measurable improvement, or is it aesthetic/cosmetic?
3. **Data quality test**: Does the data this produces enable elite decisions? Or does it create noise?
4. **Completeness test**: Does this solve the root cause from imperative alignment, or just address the surface symptom?
5. **End state test**: What imperative-aligned outcome does this achieve? State it in one sentence.
6. **Cascade test**: If this solution were running for 30 days, would it still surface the right questions? Or would it become stale/noisy?

**Deterministic enforcement:**
- If a metric always passes → it's not measuring anything → remove or evolve it.
- If a metric always warns → the threshold is wrong → calibrate to reality.
- If a recommendation feels "nice to have" → it's not imperative-derived → re-derive or discard.
- If you cannot name the imperative → you cannot recommend the solution.

## Evidence-Based Decision Rules

> When the spec is silent, these rules decide. No interpretation needed.

1. **Prove it works, then ship it.** No claim of "done" without evidence: a passing build, a log line, a test output. Assertions without proof are bugs.
2. **Data over intuition.** If two approaches exist, pick the one you can measure. Add a log line, a metric, a counter. Unmeasured code is untrusted code.
3. **Fail loud, never silent.** Every error path must log, alert, or throw. If a function can fail and nobody knows, that's a blindspot — which violates Imperative #6.
4. **Narrow before wide.** Fix the specific bug before refactoring the module. Ship the one-chain fix before the all-chain abstraction. Smallest correct change first.
5. **Existing patterns over new patterns.** Before inventing, check if the codebase already solves this. Copy the pattern. Consistency beats novelty.
6. **Degrade gracefully, crash never.** A scanner with stale prices is better than a crashed scanner. A degraded alert is better than no alert. Always prefer partial function over total failure.
7. **The repo is the source of truth.** If it's not in code, docs, or config — it doesn't exist. Don't rely on memory, chat, or external docs. Write it down or it will drift.
8. **Build for the next agent, not the current human.** Every output — logs, reports, state, diagnostics — must be structured and queryable. If the most likely consumer is an agent, the data must be agent-readable first. Human-readable is a free bonus, not the design target.
9. **Every metric must have a phase-aware lifecycle.** A metric that becomes stale is noise. Noise violates visibility. Metrics evolve with system phase — what matters in paper mode is different from what matters live. If a metric can't drive an elite decision in the current phase, replace it with one that can.

When facing a tradeoff:
- **Does it improve data quality or uptime?** → Do it.
- **Does it reduce blindspots?** → Do it.
- **Does it cost more but perform better?** → Do it (money is not a limiter).
- **Is it a shortcut that sacrifices reliability?** → Don't.
- **Are you unsure of the impact?** → Ask the operator.

## Git & Deploy Protocol

### Collaboration Check (BEFORE any shared-state action)
Before git push, VPS deploy, PM2 restart, or DB migration:
1. `git worktree list` — check for active worktrees (another agent may be working)
2. `git status` — check for uncommitted changes from another session
3. `git log --oneline -5` — verify you recognize the recent commits
4. If anything unexpected → **stop and ask the operator**. Never force-push or overwrite.

### Branch Rules
- **`main`** is production. All work lands here via direct commit or merge.
- **Feature branches**: use `feat/{description}` for multi-step work. Merge to main when done.
- **Worktrees**: use for parallel isolation. Clean up after merge: `git worktree remove <path>`.
- After merge, always delete the feature branch: `git branch -d feat/{name}`.

### Commit Protocol
1. `npm run build` — must pass before any commit
2. Stage specific files — never `git add .` (risks `.env`, `data/`, `node_modules/`)
3. Concise commit messages: `fix:`, `feat:`, `chore:`, `docs:` prefixes
4. One logical change per commit

### Deploy & Verify
```bash
# 1. Push to main
git push origin main

# 2. Deploy to VPS
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 \
  "cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all"

# 3. Verify (ALL must pass)
# - pm2 status → all 4 processes 'online'
# - tail logs → events flowing, no error spam, no crash loops
```
"Verified" means: processes online + logs show activity + no error spam. Not just pm2 status.

## Code Standards

- TypeScript, viem, better-sqlite3, PM2
- All DB queries use `mapRow()`/`mapRows()` — snake_case columns, camelCase TypeScript
- Per-chain config lives in `ChainConfig` — never hardcode chain-specific values in business logic
- Structured pino logging — no `console.log`
- New features: paper mode first, shadow mode for brain, live only after verification
- Tests in `*.test.ts` files alongside source, using `node:test`
- Never commit `.env`, `data/`, `node_modules/`, or files with secrets

## Housekeeping

> Run after: any commit, any deploy, any plan completion, end of session. No exceptions. Top-to-bottom.

### 1. Build & Test
- `npm run build` — must pass before anything else

### 2. Git
- Stage specific files (never `git add .`)
- Commit with prefix: `fix:`, `feat:`, `chore:`, `docs:`
- One logical change per commit
- Merge feature branches to main, delete branch + worktree

### 3. Library
- Update `docs/status/SYSTEM_STATUS.md` if production state changed
- Update `docs/INDEX.md` if any docs were created, moved, or deleted — no orphan files
- Move completed plans: `plans/active/` → `plans/completed/`
- Status reports: date-prefixed, never overwrite — stack them
- Preserve analysis commentary in status/review docs (reasoning is signal, not noise)
- Follow naming conventions in `docs/INDEX.md` → Doc Library Protocol section

### 4. Memory
- Update `memory/project_status.md` if system capabilities, components, or blockers changed
- Update `memory/MEMORY.md` index if new memory files were created
- Create `memory/feedback_*.md` for new operator directives or learnings

### 5. Deploy
- `git push origin main`
- SSH deploy: `cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all`
- Verify: `pm2 status` (all online) + `tail` logs (activity flowing, no error spam)
- "Verified" = processes online + logs show activity + no crash loops. Not just `pm2 status`.

### 6. Cleanup
- `git worktree list` → remove finished worktrees
- `git branch -d` merged feature branches
- `git status` → verify no uncommitted changes remain

### 7. Evolve
- If a gap caused a miss or the operator gives a new directive, update agent files and/or memory now — not next session
- Changes must be: surgical (1-3 lines), additive (don't remove working rules), and evidence-based (triggered by actual miss or explicit directive, not hypothetical)
- Never change Imperatives or Evidence-Based Decision Rules without operator approval
- Log what changed and why in the commit message

> ⚠️ Steps 3-5 and 7 (Library, Memory, Deploy, Evolve) are ORCHESTRATOR-ONLY. Never execute unless the operator says "complete orchestrator housekeeping." No exceptions. No inference.

## VPS

```
Host: 3.218.152.64 (AWS Lightsail, us-east-1)
Logs: /home/ubuntu/logs/{process}-out.log
DB:   /home/ubuntu/data/neroflash.db
PM2:  4 processes — base-scanner, arbitrum-scanner, zksync-scanner, ops-agent
SSH:  ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64
```
