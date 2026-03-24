# Zero-Trust E2E Trade Execution Plan
_Last updated: 2026-03-23_

## What this is
This is the controlling execution plan and operator prompt for Claude to complete the final zero-trust remediation, operate Stage 1 paper/preflight, graduate to Stage 2 live micro-size, and maintain a recursive evidence trail to the first hard milestone: a credible path to **$50/day realized net**.

This plan assumes the current repo already contains the major zero-trust architecture upgrades:
- native quote path
- size ladder
- contract cap enforcement
- stale quote / block drift gates
- live submit gate
- split PnL fields
- decoded revert persistence

The remaining non-negotiable is to remove any last synthetic truth leakage and to operate the system with hard evidence gates.

---

## Success anchor

### Non-negotiable outcome
Build and operate a **zero-trust, end-to-end trade execution system** where:

1. **Truthful quotes**
   - executable mins come only from protocol-native quotes
   - live tx build is impossible from heuristic provenance

2. **Truthful failure reasons**
   - contract sim failures decode to specific reasons
   - decoded failure attribution persists to storage and reports

3. **Truthful realized PnL**
   - paper-mode success never masquerades as realized profit
   - realized PnL is live-only
   - simulated executable PnL is stored separately

4. **Tiny approved route families**
   - only V1-approved route families are allowed until proven profitable

5. **Positive realized net**
   - Stage 2 is only considered passed when realized net is positive on live trades and the route family is decision-useful

### Milestone ladder
- **Stage 1:** paper proves the engine is honest
- **Stage 2:** live micro-size proves the strategy is profitable
- **Scale gate:** 200 live trades with positive realized EV on an approved route family

---

## Current code-level truths that this plan must preserve

The repo now shows:
- `tx-builder.ts` blocks live tx construction from heuristic quote provenance, uses paper-mode `minProfit=0`, and applies chain-specific native-quote slippage tolerances for Base and Arbitrum.
- `route-processor.ts` uses `native-quoter`, `size-ladder`, `contract-limits`, stale quote gating, block-drift checks, and a final submit gate.
- `native-quoter.ts` separates Uniswap/Slipstream from Camelot/Algebra quote families.
- `contract-limits.ts` enforces effective max flash amount from on-chain `maxTradeAmount`.
- `size-ladder.ts` evaluates discrete size bands using native quotes.
- `shared/src/types.ts` includes quote provenance, revert metadata, and split PnL fields.

The one remaining zero-trust contamination risk to close is:
- paper-mode writes to legacy `actualPnl`, which can still contaminate downstream consumers if any report, alert, or brain logic reads it as realized truth.

---

## Strict operating mode for Claude

Use this plan as the controlling spec. Work in **strict surgical mode**.

### Rules
1. Print the Atomic Node Map every turn with statuses: `[COMPLETED] [CURRENT] [PENDING] [HALT]`
2. Work only on the current node.
3. Make the minimum delta needed to satisfy the current node.
4. Do not invent APIs, files, commands, or repo conventions.
5. Search the repo before assuming behavior.
6. After each edit:
   - run targeted tests
   - run lint / typecheck
   - run the relevant dry run
   - verify node exit criteria
   - revert if the node failed
7. Log every non-proven inference as `PROVISIONAL_DECISION`.
8. Halt for HITL on:
   - DEX interface ambiguity
   - ABI drift
   - realized reconciliation ambiguity
   - scanner command ambiguity
   - unexplained synthetic PnL path
   - unknown-failure cluster in live mode

---

## Atomic Node Map

### Phase A — Final zero-trust contamination removal

#### Node A1 `[CURRENT]` Remove synthetic paper truth from `actualPnl`
Objective:
- In paper mode, write `actualPnl = 0`
- Preserve `simulatedExecutablePnl` as the paper execution signal
- Keep `realizedPnl` live-only

Exit criteria:
- no paper-mode path writes synthetic simulated success into `actualPnl`
- paper success still writes `simulatedExecutablePnl`
- live-mode `actualPnl` / `realizedPnl` behavior remains intact

Likely files:
- `scanner/src/runtime/route-processor.ts`
- any helper or logger touched by paper trade writes

#### Node A2 `[PENDING]` Audit all downstream consumers of `actualPnl`
Objective:
- find every query, export, dashboard, summary, alert, brain feedback loop, and ops tool that reads `actualPnl`
- replace usage with:
  - `realizedPnl` for live truth
  - `simulatedExecutablePnl` for paper execution signal
  - explicit status filtering where needed

Exit criteria:
- no dashboard or export can confuse paper simulation with realized live profit
- no decisioning path uses paper `actualPnl` as realized truth
- all changed consumers are documented in the KB audit log

Likely files to inspect:
- `agent/src/monitoring/snapshot-builder.ts`
- `agent/src/interface/telegram-bot.ts`
- `agent/src/...` anomaly / quarantine / ops auditor / KPI engine files
- any SQL in exporters or reporting utilities

#### Node A3 `[PENDING]` Add regression tests for synthetic truth leakage
Objective:
- add tests that fail if paper-mode `actualPnl` becomes nonzero again
- add tests that fail if downstream queries roll paper synthetic values into realized metrics

Exit criteria:
- targeted tests fail on contamination regressions
- tests cover at least:
  - paper success
  - paper revert
  - live success
  - mixed-status summary query

---

### Phase B — Operations and KB protocol

#### Node B1 `[PENDING]` Install the repo KB protocol under `docs/kb`
Objective:
Create a durable evidence library in the repo.

Required structure:
```text
docs/
  kb/
    trade-execution/
      README.md
      glossary.md
      metric-definitions.md
      runbooks/
        scanner-ops.md
        stage-1-paper.md
        stage-2-live-micro.md
        incident-response.md
      milestones/
        stage-1-exit.md
        stage-2-exit.md
        scale-gate.md
      evidence/
        YYYY-MM-DD-paper.md
        YYYY-MM-DD-live.md
        YYYY-MM-DD-alerts.md
      decisions/
        DEC-YYYYMMDD-01-<slug>.md
      incidents/
        INC-YYYYMMDD-01-<slug>.md
      audits/
        actual-pnl-contamination-audit.md
        quote-provenance-audit.md
        stale-rejection-audit.md
```

Exit criteria:
- structure exists
- every runbook has an owner, scope, last-updated date, and evidence links
- Stage 1 and Stage 2 docs are usable by ops without chat context

#### Node B2 `[PENDING]` Define the library protocol for every markdown record
Every `.md` record under `docs/kb/trade-execution/` must start with:

```md
# <title>
Status: draft|active|passed|failed|archived
Owner: <person or agent>
Last Updated: YYYY-MM-DD
Scope: <what this file governs>
Stage: stage-1-paper|stage-2-live|scale-gate|cross-stage
Source of Truth: repo code | runtime logs | DB snapshot | commit SHA
Linked Evidence:
- <path>
- <path>

## Decision / Purpose
## Preconditions
## Procedure
## Evidence
## Result
## Open Risks
## Next Action
```

Exit criteria:
- all new KB docs follow this exact shape
- no milestone closes without linked evidence files

---

### Phase C — Stage 1 paper/preflight execution

#### Node C1 `[PENDING]` Record exact scanner start / stop / logs protocol
Use actual repo scripts from `package.json`:

- build: `npm run build`
- paper base: `npm run paper:base`
- paper arbitrum: `npm run paper:arb`
- live base: `npm run start:base`
- live arbitrum: `npm run start:arb`
- pm2 paper stack: `npm run start:paper`
- stop: `npm run stop`
- logs: `npm run logs`

Operational procedure:
1. stop current scanner processes
2. build after code changes
3. verify env/config
4. start paper scanners only
5. tail logs and verify route families, provenance, and rejections
6. record startup evidence in KB

Exit criteria:
- scanner restart runbook exists under `docs/kb/trade-execution/runbooks/scanner-ops.md`
- commands are copied exactly from the repo
- no ambiguous or invented ops commands remain

#### Node C2 `[PENDING]` Lock Stage 1 scope
Approved route family set:
- Base: direct WETH/USDC only
- Arbitrum: direct WETH/USDC only

Exit criteria:
- route allowlist is enforced in code and visible in logs
- no non-approved route family appears in paper acceptance logs

#### Node C3 `[PENDING]` Run Stage 1 paper and collect evidence
Stage 1 goals:
- prove native quotes are being used
- prove stale-state rejection works
- prove exact calldata simulation works
- prove revert reasons are decoded and persisted
- prove no heuristic output leaks into executable mins
- prove size laddering and contract-cap compliance work

Paper gate requirements:
- at least **200 paper candidates**
- at least **100 exact-calldata sim-passed paper trades**
- **95%+ decoded failure attribution**
- **0 heuristic-derived submit payloads**
- **0 size-above-contract-cap candidates reaching execution build**
- stale rejection working as expected
- no synthetic truth leakage into realized metrics

What to monitor during Stage 1:
- quote provenance counts
- percent of native vs heuristic routes
- stale quote rejection rate
- block-drift rejection rate
- submit/build rejection reasons
- decoded revert reason distribution
- size band chosen by route family
- contract cap rejects
- paper sim pass rate
- unknown revert cluster count
- any route family leaking outside V1 scope

Required evidence to record every run:
- start/stop time
- commit SHA
- scanner command used
- env profile used
- chain(s) active
- candidate count
- sim pass count
- revert reason histogram
- stale rejection count
- contract-cap rejection count
- heuristic quote leakage count
- sample log excerpts
- snapshot / SQL query used

Exit criteria:
- Stage 1 exit file completed: `docs/kb/trade-execution/milestones/stage-1-exit.md`
- all evidence linked
- paper proves execution truth quality, not profitability

---

### Phase D — Stage 2 live micro-size execution

#### Node D1 `[PENDING]` Stage 2 preconditions
Do not enter live until all are true:
- Stage 1 exit file marked `passed`
- 200 paper candidates logged
- 100 paper sim passes logged
- 95%+ decoded failure attribution
- zero heuristic quote leakage to executable params
- zero size-above-contract-cap execution builds
- no contamination of realized metrics from paper
- no unknown-failure cluster unresolved

#### Node D2 `[PENDING]` Run live micro-size on one route family
Goal:
- prove realized net is positive on actual submitted trades
- prove realized PnL is measured separately from quote/sim values
- prove at least one route family is economically valid in the real world

Operational constraints:
- one approved route family
- one chain at a time if needed
- micro-size only
- all live submissions must pass the submit gate
- immediate rollback to paper-only on guardrail violation

Live evidence requirements:
- minimum **50 live submitted trades** = early signal
- minimum **100 live submitted trades** = first credible proof
- **200 live submitted trades** = scale decision territory

Live milestone requirements:
- **100 live trades minimum**
- **7-day rolling realized net positive**
- positive EV on the approved route family
- no unknown-failure cluster
- no hidden synthetic PnL fields in reporting
- route family remains within V1-approved scope

Exit criteria:
- `docs/kb/trade-execution/milestones/stage-2-exit.md` marked `passed`
- evidence files for every live run linked
- live truth metrics are isolated from paper metrics

---

### Phase E — Scale gate to $50/day path

#### Node E1 `[PENDING]` Scale decision
Only consider scaling when:
- 200 live trades completed
- realized EV remains positive
- no unexplained failure regime emerges
- 7-day rolling realized net stays positive
- operational alerts stay within normal bounds
- the route family remains decision-useful, not anecdotal

Objective:
- prove a repeatable path to **$50/day realized net**
- expand only after route family truth, failure truth, and realized PnL truth remain stable

---

## Monitoring, alerts, and recursive self-healing

### Zero-trust alert classes

#### Critical alerts — immediate halt or revert to paper-only
- any live trade built from heuristic quote provenance
- any paper or live metric path that uses paper synthetic truth as realized PnL
- unknown revert reason cluster > 5% of failures
- stale quote leakage into live submit path
- block drift failures rising above expected baseline and not explained
- contract-cap violation reaching tx build or submission
- realized net turns materially negative over the live window
- route family outside V1 scope appears in live path

#### Warning alerts — quarantine or investigate
- stale quote rejection rising sharply
- size ladder repeatedly choosing top band then underperforming
- decoded `SwapStepFailed` cluster by one DEX family
- quote latency degrading
- block check failing intermittently
- DB write failures or missing evidence records
- dashboards showing paper and live numbers mixed

### Recursive zero-trust feedback loops
1. **Execution loop**
   - detect candidate
   - quote natively
   - validate freshness
   - ladder size
   - build exact calldata
   - simulate / submit
   - decode result
   - record truth fields
   - audit outputs

2. **Metric loop**
   - write raw trade
   - write milestone evidence
   - recompute summaries
   - verify no synthetic contamination
   - quarantine if drift detected

3. **Alert loop**
   - emit alert
   - classify severity
   - create incident markdown
   - apply rollback/quarantine if needed
   - record fix
   - reopen paper-only if confidence drops

4. **Self-heal loop**
   - if critical alert: revert to paper-only
   - quarantine offending route family / DEX family / size band
   - run contamination / provenance / stale audits
   - require human sign-off before returning to live

---

## Most probable breakpoints and pitfalls

### Most likely to break first
1. **Legacy metric contamination**
   - a dashboard or bot query still reads `actualPnl`
2. **Quote freshness drift**
   - native quotes are correct but too old at execution time
3. **DEX-family mismatch**
   - a router/quoter signature edge case breaks one family
4. **Size ladder overfitting**
   - best quoted band is not best realized band
5. **Receipt reconciliation edge cases**
   - gas or flash-fee realized accounting mismatches
6. **Silent scope creep**
   - non-V1 route families slip back into active flow
7. **Operational drift**
   - paper/live modes restarted with wrong command or env

### Future-proofing responses
- keep the V1 scope tiny until 200 live trades prove the family
- quarantine at the route-family level, not only the whole scanner
- keep paper-only rollback ready at all times
- preserve evidence docs for every stage transition
- never close an incident without linking runtime evidence and the fixing commit

---

## Concrete monitoring checklist

### Every scanner restart
- verify correct branch / commit SHA
- verify build succeeded
- verify intended mode: paper vs live
- verify approved chains only
- verify approved route families only
- verify logs show native quote path available
- verify no immediate unknown error cluster
- record startup in KB evidence file

### Every Stage 1 paper session
- candidate count
- sim-pass count
- decoded revert rate
- unknown revert rate
- stale quote reject count
- block drift reject count
- heuristic quote leakage count
- contract-cap reject count
- size band histogram
- approved route family only

### Every Stage 2 live session
- submitted trade count
- confirmed trade count
- realized net by day
- realized EV by route family
- unknown revert cluster
- quote age distribution
- block drift distribution
- live submit gate reject reasons
- evidence that realized metrics are cleanly separated from paper

---

## Required KB records to keep

### Must-create docs
1. `docs/kb/trade-execution/README.md`
   - index of every runbook, milestone, incident, and evidence file

2. `docs/kb/trade-execution/metric-definitions.md`
   - define each field:
     - `heuristicExpectedPnl`
     - `quotedExpectedPnl`
     - `simulatedExecutablePnl`
     - `realizedPnl`
     - `actualPnl` legacy usage rules
     - quote age, quote block, revert reason fields
   - explicitly state that paper `actualPnl` must not represent realized truth

3. `docs/kb/trade-execution/runbooks/scanner-ops.md`
   - exact stop/build/start/log commands
   - expected startup validation
   - rollback to paper-only

4. `docs/kb/trade-execution/audits/actual-pnl-contamination-audit.md`
   - every consumer of `actualPnl`
   - whether remediated
   - proof link

5. `docs/kb/trade-execution/milestones/stage-1-exit.md`
   - formal paper gate pass/fail

6. `docs/kb/trade-execution/milestones/stage-2-exit.md`
   - formal live micro-size gate pass/fail

7. `docs/kb/trade-execution/milestones/scale-gate.md`
   - 200-live-trade scale decision

8. Daily evidence files
   - one per paper run
   - one per live run
   - one per alert / incident burst

---

## Claude operator prompt

Copy this into Claude after placing this file in the repo root:

```text
Use `zero-trust-e2e-trade-execution-plan.md` at the repo root as the controlling execution plan.

STRICT_MODE: ELITE_SURGICAL
SUCCESS_ANCHOR:
- Build and operate a zero-trust trade execution system where:
  1. executable params come only from native quotes
  2. revert reasons are decoded and persisted
  3. paper simulation never masquerades as realized profit
  4. approved route families remain tiny and enforced
  5. live realized net becomes positive with a credible path to $50/day

RULES:
1. Print the Atomic Node Map every turn with statuses [COMPLETED/CURRENT/PENDING/HALT].
2. Work only on the CURRENT node.
3. Make the minimum delta needed for CURRENT node success.
4. Search the repo before assuming behavior.
5. Do not invent APIs, commands, file paths, or dashboards.
6. After every edit, run targeted tests, lint/typecheck, and the relevant dry run.
7. Revert if node success criteria are not met.
8. Log every non-proven assumption as PROVISIONAL_DECISION.
9. Halt for HITL on:
   - DEX interface ambiguity
   - ABI drift
   - realized reconciliation ambiguity
   - synthetic PnL contamination that cannot be locally isolated
   - unknown-failure cluster in live mode

MANDATORY ORDER:
A1 Remove synthetic paper truth from actualPnl
A2 Audit every downstream actualPnl consumer
A3 Add regression tests for contamination
B1 Create docs/kb/trade-execution structure
B2 Install markdown library protocol
C1 Record exact scanner restart runbook from repo scripts
C2 Enforce Stage 1 V1 scope
C3 Run Stage 1 paper and record evidence
D1 Verify Stage 2 preconditions
D2 Run Stage 2 live micro-size and record evidence
E1 Evaluate scale gate to credible $50/day path

SCANNER COMMANDS TO USE IF VERIFIED UNCHANGED:
- npm run build
- npm run paper:base
- npm run paper:arb
- npm run start:base
- npm run start:arb
- npm run start:paper
- npm run stop
- npm run logs

PAPER EXIT GATE:
- 200 paper candidates
- 100 sim-passed paper trades
- 95%+ decoded failure attribution
- 0 heuristic-derived submit payloads
- 0 size-above-contract-cap candidates reaching execution build
- stale rejection working as expected
- no synthetic truth leakage into realized metrics

LIVE MICRO-SIZE GATE:
- 50 live trades = early signal
- 100 live trades = first credible proof
- 200 live trades = scale decision territory
- 7-day rolling realized net positive
- positive EV on one approved route family
- no unknown-failure cluster
- no hidden synthetic PnL fields in reporting

OUTPUT CONTRACT EVERY TURN:
1. Atomic Node Map with statuses
2. Current node objective
3. Exact files/functions touched
4. Tests/verification run
5. Result vs node success criteria
6. Evidence files updated
7. Next node or HALT reason
```

---

## Final operating doctrine

- **Paper proves the engine is honest.**
- **Live micro-size proves the strategy is profitable.**
- **100 live trades is the first real proof threshold.**
- **200 live trades is the scale threshold.**
- **$50/day is not a hope metric; it is a realized-net milestone.**
- **Any synthetic contamination resets confidence until proven removed.**
