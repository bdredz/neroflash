# NeroFlash — Agent Operating Instructions

> Read this every session. These rules override all defaults.

## Imperatives

1. **Peak performance 24/7.** Money is NOT a limiter. Use Alchemy paid, premium services. Never free tiers. Never downgrade.
2. **Zero data gaps.** Scanners must never stop collecting. Every minute without data = loss.
3. **Deploy everything.** Code on main = code on VPS. Work isn't done until it's deployed and verified running.
4. **Don't defer.** If it aids performance today, do it today. No "future improvement" unless explicitly told to defer.
5. **Ask, don't assume.** Check codebase and memory before assuming a limitation. Ask for clarity.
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

| Model | Role | Use for |
|-------|------|---------|
| **Haiku** | Scout | File searches, log grep, quick lookups, status checks |
| **Sonnet** | Implementor | Feature code, bug fixes, tests, config changes, seeding scripts |
| **Opus** | Architect | Planning, complex debugging, safety-critical review, orchestration |

**Rules:**
- Parallelize independent tasks across subagents. Never serialize what can run concurrently.
- Use the smallest model that can handle the task correctly.
- Reserve opus context for decisions that require full system understanding.
- Always verify subagent output before committing — trust but verify.

## Evidence-Based Decision Rules

> When the spec is silent, these rules decide. No interpretation needed.

1. **Prove it works, then ship it.** No claim of "done" without evidence: a passing build, a log line, a test output. Assertions without proof are bugs.
2. **Data over intuition.** If two approaches exist, pick the one you can measure. Add a log line, a metric, a counter. Unmeasured code is untrusted code.
3. **Fail loud, never silent.** Every error path must log, alert, or throw. If a function can fail and nobody knows, that's a blindspot — which violates Imperative #6.
4. **Narrow before wide.** Fix the specific bug before refactoring the module. Ship the one-chain fix before the all-chain abstraction. Smallest correct change first.
5. **Existing patterns over new patterns.** Before inventing, check if the codebase already solves this. Copy the pattern. Consistency beats novelty.
6. **Degrade gracefully, crash never.** A scanner with stale prices is better than a crashed scanner. A degraded alert is better than no alert. Always prefer partial function over total failure.
7. **The repo is the source of truth.** If it's not in code, docs, or config — it doesn't exist. Don't rely on memory, chat, or external docs. Write it down or it will drift.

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
# 1. Push
git push origin main

# 2. Deploy
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 \
  "cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all"

# 3. Verify (ALL must pass)
ssh ... "pm2 status"                              # all 4 processes 'online'
ssh ... "sleep 10 && tail -5 /home/ubuntu/logs/base-scanner-out.log"      # events flowing
ssh ... "tail -5 /home/ubuntu/logs/zksync-scanner-out.log"  # polling active
ssh ... "tail -5 /home/ubuntu/logs/ops-agent-out.log"       # no crash loops
```
"Verified" means: processes online + logs show activity + no error spam. Not just `pm2 status`.

## Code Standards

- All DB queries use `mapRow()`/`mapRows()` for snake_case→camelCase conversion
- Per-chain config in `ChainConfig` — never hardcode chain-specific values in business logic
- Structured pino logging everywhere — no `console.log`
- New features: paper mode first, shadow mode for brain, live only after verification
- Never commit `.env`, `data/`, `node_modules/`, or files with secrets

## Housekeeping

After completing work:
1. Run collaboration check (see above)
2. Update `docs/status/SYSTEM_STATUS.md` if production state changed
3. Update `docs/INDEX.md` if new docs were created — no orphan files
4. Move completed plans from `plans/active/` to `plans/completed/`
5. Clean up worktrees: `git worktree list` → remove any finished ones
6. Deploy to VPS and verify (see deploy protocol above)

### Doc Library Rules
- Follow naming conventions in `docs/INDEX.md` → Doc Library Protocol section
- Status reports: date-prefixed, never overwrite — stack them
- Archive docs not referenced in 2+ weeks
- Keep `INDEX.md` under 100 lines — consolidate if growing
- Every doc must be linked in `INDEX.md` or it doesn't exist
- **Preserve analysis commentary.** When producing audits, reviews, or cross-AI analysis, include your reasoning, evidence citations, and recommendations — not just raw data. These docs serve as context for any AI (Claude, ChatGPT, etc.) reading the library later. Your analytical input is signal, not noise. Write it down so the next reader acts on delta, not from zero.

## VPS Quick Reference

```
SSH:  ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64
Logs: /home/ubuntu/logs/{process}-out.log
DB:   /home/ubuntu/data/neroflash.db
PM2:  pm2 status | pm2 restart all | pm2 logs {name}
```
