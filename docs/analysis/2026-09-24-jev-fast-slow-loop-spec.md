# Jev Fast/Slow Loop — Zero-Trust Analysis and Spec

> Date: 2026-09-24
> Inputs reviewed: full repo at `8a476f1`, Gemini exports (2026-09-23, two files), the "self-rewriting solana trading system on a $8 vps" article screenshot, and the operator-supplied TypeSafe implementation brief (docs.typesafe.ai as of 2026-09-23). Rev 2 (2026-09-24): Jev API details corrected from the brief; §10 added.
> Posture: STRICT_MODE ELITE_SURGICAL. Nothing in here is "done" until it runs on a box and produces a log line.

---

## 0. Verdict (read this if nothing else)

1. **Do not bolt Jev onto the existing NeroFlash flash-loan arb.** Arb is deterministic math plus latency. A probabilistic classifier adds 70–500 ms and zero edge to a pipeline whose blocker is a structural ~0.05 % negative spread (A6.1). The wrong tool for that problem.
2. **The article's architecture is sound, but for a different game:** directional Solana token momentum with a 15 s decision cadence and a nightly policy rewrite. That game is *not* won on speed. Nobody on a $5 VPS calling two HTTP APIs out-races colocated searchers on a 400 ms chain. The advantage available to you is **decision calibration + execution hygiene + a self-correcting policy with a hard sanitization gate** — and that is exactly what the article is actually selling, under a "speed" headline.
3. **Build it as a new workspace in this monorepo**, reusing what NeroFlash already got right (zero-trust PnL contract, incidents table, dead-man switch, kill switch, Telegram control plane, deploy verification). Keep the EVM scanners running untouched.
4. **Port one thing back into NeroFlash:** the slow loop. The Probability Brain's scorer is hand-weighted constants (`scanner/src/brain/scorer.ts`). A nightly reasoning-model rewrite of those weights behind a sanitization gate + replay backtest is the highest-leverage change to the existing system, and it needs no Jev.
5. **Box:** Gemini's hardware facts are wrong (§3). Correct pick for the Solana loop is Hetzner **CPX31 or CCX13 in Ashburn (`ash`)**, Ubuntu 24.04. Not CX22 (Intel line, EU-only). Not Vultr "Ashburn" (Vultr has no Ashburn region; nearest is New Jersey). And per Imperative #1, a $5 box is a downgrade by definition — spend the extra $10.

---

## 1. What the article actually describes (reconstructed)

Screenshot is 105 px wide; body text is unreadable, section headers and figures are legible. Reconstruction below merges headers with Gemini's read of the source. Items marked ⚠ are unverifiable from the evidence in hand.

| Section (from screenshot) | Content | Zero-trust note |
|---|---|---|
| Hero: "JEV TEST $38,914.11 +$4,344.55", tabs **Jev / Fable / Hermes** | A three-way comparison dashboard: Jev-driven loop vs. a Claude Fable-driven loop vs. a Hermes (Nous) agent loop | ⚠ Timeframe, starting capital, fees, and whether this is paper or live are not visible. Treat as marketing until reproduced. |
| "One decides. One rewrites." | Fast loop = Jev; slow loop = Fable (Claude). Hermes appears as the third comparator | Fable = the model writing this doc. Its role is nightly policy rewrite, not per-tick decisions. |
| "make a decision model, not a chat model" + JSON request/response blocks | Jev `POST https://api.typesafe.ai/v1/systemone` with a `state` and a `questions` map (`choice` / `score` / `noul`); output is typed answers with probabilities, never text | Schema confirmed from the TypeSafe brief. Article's exact call: state `"thin bot_war pumping violent flat green wide calm early mid quiet held"`, questions `action` (choice buy/sell/hold) + `skip_this_cycle` (noul). |
| "It can't do math. So I never give it a number." + mapping table (`thin`, `bot_war`, `pumping`, `violent`) | Quantile-bucket every numeric feature into a categorical token before it reaches the model | This is the single most important design idea in the article. It is also where fragility hides: bucket edges must be *calibrated from your own data*, not hand-picked. |
| "keep the whole state in twelve words" | State string ≈ 12 tokens | Correct for latency and cost. Also the ceiling on how much the model can know. |
| "ask ... questions ... answer with thresholds" | Multiple typed questions per call; deterministic threshold layer converts probabilities to actions | The threshold layer is the real policy. It, not the model, is what the slow loop rewrites. |
| "Two of them a day. The result is ..." | Trade frequency is low (≈2/day) | ⚠ This is a swing bot, not HFT. "Under 100 ms" is irrelevant at 2 trades/day. |
| "By day it trades. By night it rewrites itself" + comparison table (15 s loop / nightly 03:00 / $0.042 per M tokens) | Fast loop every 15 s; slow loop once at 03:00; the slow loop rewrites the fast loop's instructions | — |
| "the night model proposes, [parser] disposes" | Sanitization gate between the reasoning model's output and production config; referenced a "Morse code" prompt-injection attack | Correct and mandatory. §6.6 hardens it beyond a parser. |
| "Every 15 seconds it decides. Once, daily, at 03:00." | Cadence summary | — |
| "Two wallets. The AI can't touch either." → "Holds everything" / "Holds the stake only" | Treasury (cold) + hot execution wallet; the model emits JSON intents, a separate signer validates and signs | Correct. §6.5 specifies process/OS isolation, not just "env var". |
| "The hot key swaps. Phantom gets paid" | Profits swept one-way to the treasury wallet | — |
| "the stack", "what it actually costs" | $8 VPS, Jev, a reasoning model, a Solana RPC | ⚠ "$8" excludes paid RPC, Jito tips, and priority fees, which will dominate. |
| "still this isn't for you", "faq", "sign-off" | Caveats | — |

**Bottom line on the article:** the architecture (bucketed state → typed decision → deterministic thresholds → isolated signer; nightly rewrite behind a gate) is good engineering. The performance claim is unverified, the "speed" framing is misleading, and the $8 cost is not the real cost.

## 2. What NeroFlash actually is today (repo truth)

| Fact | Evidence | Why it matters here |
|---|---|---|
| Last commit 2026-03-30; today is 2026-09-24 | `git log` | Six months dormant. SYSTEM_STATUS (2026-03-25) is stale; VPS state unknown. Verify before assuming anything is running. |
| Blocked on structural no-edge, not on tooling | SYSTEM_STATUS A5/A6.1: round-trip loss ~1.29 % → ~0.05 % after fee-truth fix; still negative pre-ladder | No decision model fixes a negative expected value. Only a different opportunity set does. |
| Already sits in us-east-1 (AWS Lightsail) | SYSTEM_STATUS Infrastructure | Base and Arbitrum sequencers are in AWS us-east. Moving the EVM scanners to Hetzner Ashburn gains nothing and may lose intra-AWS latency. The box question is **only** about a new Solana workload. |
| Probability Brain = hand-weighted linear scorer in shadow mode | `scanner/src/brain/scorer.ts`, `policy.ts`, `config.ts` (`PROBABILITY_BRAIN_MODE` defaults `shadow`) | This is the natural target for a slow-loop rewrite. Weights are constants; no learning happens today beyond fingerprint win-rate rollups. |
| A parameter optimizer already exists and mutates `system_state` every 15 min | `agent/src/decisions/parameter-optimizer.ts` | Unbounded, no gate, no rollback, no replay. This is the anti-pattern the article's sanitization gate exists to prevent. Any slow loop must supersede it, not sit beside it. |
| Zero-trust PnL contract is real and tested | `zero-trust-pnl.test.ts` (12 tests), `actualPnl = 0` in paper | Reuse verbatim for the Solana loop: paper `actualPnl` is always 0; paper signal lives in `simulatedExecutablePnl`. |
| Control plane exists: kill switch, dead-man (30 s / 5 min), incidents, Telegram, deploy verification | `route-processor.ts` dead-man block, `verify-deploy.sh`, `telegram-bot.ts` | Reuse. Do not rebuild. |
| **Bug:** `/golive` registered twice | `telegram-bot.ts:886` (pair-id form) and `:1102` (chain form with the ≥50-paper-trade gate). Telegraf runs the first match; the documented, gated handler is unreachable | The safety gate SYSTEM_STATUS documents does not execute. Fix before any live switch. |
| Hot key is loaded by the scanner process itself | `tx-submitter.ts` `privateKeyToAccount(getPrivateKey())`, `tx-simulator.ts` reads `DEPLOYER_PRIVATE_KEY` | The process that talks to RPCs and (in a Jev design) to a third-party API holds the key. Violates the two-wallet isolation the article gets right. |
| `memory/` directory referenced by CLAUDE.md does not exist | `ls memory` | Housekeeping rule points at nothing. Either create it or remove the rule. |
| Trade exporter auto-commits `data/` on the VPS | SYSTEM_STATUS P1 | Still unresolved; will bite any new deploy. |

## 3. Assumptions challenged

### Yours
- **"Speed and precision = competitive advantage."** Speed is not available to you at this tier: Solana slot ≈ 400 ms, Jito auction ≈ 200 ms window, Jev round-trip 70–500 ms, Jupiter quote 100–300 ms, VPS→RPC 5–15 ms. You cannot be first. **Precision is available**: calibrated probabilities, truthful fills, tight exits, and a policy that measurably improves nightly. Design for precision; treat speed as hygiene (don't be slow), not as edge.
- **"I like the architecture in the article."** Agreed, with three hardenings it doesn't show: (1) bucket edges calibrated from your own distribution, nightly; (2) the sanitization gate must include a replay backtest, not just a parser; (3) signer isolation at the OS/process level, not an env var.
- **"$5 VPS."** Contradicts Imperative #1 ("never downgrade") and the RPC/tip economics. The box is the cheapest line item; a dedicated-vCPU box is ~$14.

### Gemini's
- **Hetzner CX22 in Ashburn:** does not exist. CX (Intel, shared) is EU-only. US locations (Ashburn `ash`, Hillsboro `hil`) offer CPX (AMD shared) and CCX (AMD dedicated).
- **Vultr High-Performance in Ashburn:** Vultr has no Ashburn region. East-coast options are New Jersey, Atlanta, Miami.
- **"Many Solana RPCs and Jupiter run in Ashburn":** partially. Solana stake is concentrated in Frankfurt/Amsterdam/NY-NJ. Jito block engine regions: `ny`, `amsterdam`, `frankfurt`, `tokyo`, `slc`. Ashburn→NY is ~7 ms; acceptable. NJ would be ~1 ms to Jito NY. Ashburn is the right compromise only if you also want proximity to AWS us-east for anything EVM. If the box is Solana-only, **New Jersey (Vultr `ewr`) or Latitude.sh NY** is strictly better than Ashburn.
- **"Node.js or Python 3.11":** this repo is TypeScript + viem + pino + better-sqlite3. Stay in TypeScript. `@solana/web3.js` v2 (`@solana/kit`) + Jupiter Swap API.
- **"Free tier or $20/mo RPC":** Imperative #1 says no. Helius Business or Triton with a dedicated node is the floor for a loop whose signal is on-chain state.
- **"DeepSeek R1 or Claude 3.5 Sonnet for the slow loop":** use the model with the best reasoning you can pay for. The slow loop runs once a day; cost is irrelevant. The article uses Fable; do the same.

### Mine (flagged so you can check them)
- **Jev's `confidence` is not accuracy.** TypeSafe's docs: "Confidence describes the answer's shape, not whether it is correct. Validate on real data." The article's Step 5 premise ("0.81 confidence means it should be right ~80% of the time") is contradicted by the vendor. Jev has no market training, no per-account fine-tuning, and reads state literally. Until §6.4's calibration ledger shows Brier < 0.22 and ECE < 0.05 on **your** decisions, treat its output as a zero-shot prior, not a probability.
- A 12-token state cannot encode a rug. Rug/honeypot screening is a deterministic pre-filter (§6.2), not a model question.
- The Jev API shape below is reconstructed from secondary sources. First deliverable is a contract test, not a feature.

## 4. Where a decision model belongs (and where it doesn't)

| Decision | Deterministic? | Right tool |
|---|---|---|
| Is this arb route profitable at this size right now? | Yes (quote math) | Native quoter + size ladder (already built) |
| Is this token a rug/honeypot? | Mostly (mint/freeze authority, LP lock, holder concentration) | Deterministic pre-filter |
| Is this momentum real or wash? Enter, hold, scale out, exit? | No — fuzzy, regime-dependent | **Jev Choice + Noul** with calibrated thresholds |
| What size, given regime and drawdown? | Policy | Deterministic threshold table, rewritten nightly by the slow loop |
| Which thresholds/bucket edges/weights should change after today? | Reasoning over evidence | **Slow loop (Fable) behind a sanitization gate + replay** |
| Should the system trade at all right now? | Safety | Kill switch, dead-man, daily loss cap — never model-controlled |

## 5. Infrastructure spec

### 5.1 Box
- **Primary:** Hetzner Cloud **CCX13** (2 dedicated AMD vCPU, 8 GB, 80 GB NVMe, ~$14/mo) in **Ashburn (`ash`)**, Ubuntu 24.04 LTS. Dedicated vCPU removes noisy-neighbour jitter, which matters more than clock speed for a 5–15 s loop. Fallback if CCX is out of stock in `ash`: CPX31.
- **If Solana-only:** Vultr High Performance AMD 2 vCPU/4 GB in **New Jersey (`ewr`)**, ~$24/mo, for ~1 ms to Jito NY.
- Ashburn also keeps you ~1 ms from AWS us-east-1 if you ever consolidate the EVM scanners. **Do not migrate the EVM scanners now.** Different work, different box, different failure domain.

### 5.2 Base image (idempotent bootstrap script, checked into `infra/solana/bootstrap.sh`)
- `chrony` with pool + Cloudflare NTS; assert |offset| < 5 ms before starting (Jito/Jupiter deadlines are wall-clock).
- Node 22 LTS via nodesource; `pm2` + `pm2-logrotate` (mirror current 10 MB × 5 config).
- SQLite WAL mode, `synchronous=NORMAL`, on NVMe; `data/` **outside** the git checkout (fixes the P1 VPS HEAD-drift bug at the same time).
- `ufw`: deny all inbound except SSH from your IP; no listening services. Telegram is outbound only.
- Two OS users: `nero-brain` (decision + data processes) and `nero-signer` (signer only). Signer key file `0400 nero-signer`, in `/etc/nero/signer.key`, never in `.env`, never readable by the brain user.
- `unattended-upgrades` security-only; kernel updates on operator schedule (a reboot = data gap; Imperative #2).
- Outbound allowlist by design: RPC provider, Jupiter, Jito, Jev, Anthropic API, Telegram. Document in `docs/CHAINS.md` §Solana.

### 5.3 Data providers (paid, per Imperative #1)
| Need | Provider | Why |
|---|---|---|
| Account/program WebSocket + priority-fee API + sender | **Helius Business** (or Triton dedicated) | Sub-100 ms account updates; `getPriorityFeeEstimate`; regional endpoints |
| Swap routing/quotes | Jupiter Swap API (paid tier, `api.jup.ag`) | Best-execution routing, `computeUnitPriceMicroLamports`, dynamic slippage |
| Bundle submission | Jito block engine `ny` | Atomic bundle + tip beats priority-fee-only under contention |
| Token safety metadata | RugCheck API + Helius DAS | Mint/freeze authority, LP lock, top holders |
| Decision model | TypeSafe Jev (`jev-latest`, direct API; OpenRouter as fallback path) | 70–500 ms typed decisions |
| Slow loop | Anthropic API, Claude Fable 5.1 | Nightly reasoning + rewrite proposal |

## 6. Software spec — new workspace `solana/`

Monorepo workspace beside `scanner/`, `agent/`, `shared/`. Reuses `neroflash-shared` (DB, pino, mappers, system_state, incidents, kill switch). Four PM2 processes, each single-responsibility, each with its own heartbeat row in `scanner_heartbeats` (chain = `solana`).

```
solana/src/
  ingest/        state-collector.ts      WS + REST → raw features → SQLite (raw, never lossy)
  encode/        bucketizer.ts           raw → 12-token state; edges from policy.json; versioned vocab
  decide/        jev-client.ts           typed client, contract-tested; timeout 800 ms; circuit breaker
                 policy-engine.ts        probabilities × thresholds → intent; hard caps immutable
  execute/       intent-validator.ts     schema + caps + dedupe + kill/dead-man gates
                 jupiter-router.ts       quote → swap tx (unsigned)
                 signer-ipc.ts           unix socket to nero-signer; sends tx bytes, gets signature
                 submitter.ts            Jito bundle w/ tip; fallback Helius sender; confirm; fill audit
  ledger/        decision-ledger.ts      every state, every probability, every intent, every fill
                 calibration.ts          Brier/ECE per bucket, rolling 24 h / 7 d
  night/         reflector.ts            builds evidence pack → Fable → proposal
                 gate.ts                 schema + bounds + diff-limit + replay backtest → accept/reject
                 replay.ts               deterministic re-run of last N days of ledger under a candidate policy
  signer/        (separate process, separate OS user) validates intent hash, signs, nothing else
```

### 6.1 Fast loop (tick = 5 s, not 15 s)
- 15 s is the article's choice for cost. At $0.042/M input tokens, a 12-token state is ~$0.000001/call. Cost is not the constraint; **state freshness** is. 5 s tick, event-driven early wake on a >2 % price move of a held position.
- Per tick, per tracked token (cap 20): read latest raw features from SQLite (collector writes them continuously), bucketize, call Jev once with all questions batched, apply policy, emit intent or `skip`.
- **Hard latency budget** per tick: 1,500 ms end-to-end, logged as `tick_latency_ms`; breach → `route_latency_exceeded`-style rejection and incident after 3 consecutive. Reuse `MAX_ROUTE_LATENCY_MS` semantics.

### 6.2 Deterministic pre-filters (run before any model call; token never reaches Jev if any fails)
- Mint authority revoked; freeze authority revoked; LP ≥ 80 % locked/burned; top-10 holders < 30 %; age ≥ N minutes; ≥ M unique buyers; not on denylist; RugCheck score above threshold.
- All thresholds live in `policy.json` **except** the authority checks, which are immutable.

### 6.3 State encoding
- Raw features (always persisted): price velocity 1 m/5 m/15 m, volume 5 m vs 1 h, buy/sell ratio, unique buyers 5 m, liquidity USD, liquidity delta 15 m, top-holder delta, dev-wallet activity, network congestion (priority-fee p50), position state (flat / in-profit / in-loss / age bucket), realized daily PnL bucket.
- Each mapped to 3–5 ordinal tokens by **quantile edges computed from the last 7 days of your own raw data**, stored in `policy.json` under `bucket_edges`, recomputed nightly by the gate (not by the model). Hand-picked edges are how "thin" silently becomes "normal" as the market changes.
- Vocabulary is versioned (`state_vocab_v`); a vocab change invalidates calibration stats and starts a new calibration window. Never compare Brier across vocab versions.

### 6.4 Decision contract and calibration
- Questions per tick (all typed, one request):
  - `Choice` action ∈ {`enter`, `hold`, `scale_out_half`, `exit_all`, `skip`}
  - `Noul` "position will be higher in 10 minutes"
  - `Score` risk ∈ {`low`, `medium`, `high`, `extreme`}
- **Ledger** stores the full probability vector, the realized outcome at +10 m and at exit, and the policy version. Nightly: Brier score and ECE per action and per state token. **Gate rule:** a policy that trades on a question whose 7-day Brier > 0.25 is rejected regardless of PnL.
- Circuit breaker: Jev p95 > 800 ms or error rate > 5 % over 5 min → `hold`-only mode + incident. Never fail open into `enter`.

### 6.5 Execution and wallet isolation
- The brain process never sees a key. It emits `intent {token, side, size_lamports, max_slippage_bps, policy_v, state_hash, nonce}` to the signer over a unix socket.
- Signer (separate OS user, separate PM2 process, no network except RPC for blockhash): validates schema, re-checks immutable caps (`max_position_usd`, `max_daily_loss_usd`, `max_open_positions`, denylist), checks kill switch + dead-man from `system_state`, checks intent nonce monotonic, signs, returns signature. Any failure = reject + incident. This is the same dead-man pattern `route-processor.ts` already uses.
- Submission via Jito bundle with tip from `getPriorityFeeEstimate` p75, capped in policy; fallback Helius sender. Always `simulateTransaction` first. Record `quoted_out`, `filled_out`, `slippage_bps`, `tip_lamports`, `slot_sent`, `slot_landed` — the Solana equivalent of NeroFlash's truthful-fill rule.
- Treasury sweep: daily, hot → cold, everything above `hot_float_usd`. One direction only; signer has no instruction for the reverse.
- Paper mode = identical pipeline, signer replaced by a stub that returns a fake signature and the executor records `simulatedExecutablePnl` from Jupiter quotes at entry and exit. `actualPnl = 0` in paper, exactly as today.

### 6.6 Slow loop (03:00 America/New_York) and the sanitization gate
- **Reflector** builds an evidence pack: yesterday's ledger aggregated by state token and action (counts, win rate, avg PnL, Brier), fill quality, tip spend, worst 5 trades with full state history, current `policy.json`. **Token names, symbols, and any on-chain string never enter the prompt** — only numbers, enum tokens, and hashes. That removes the injection surface the article's "Morse code" reference alludes to.
- Fable returns a **JSON Patch against `policy.json`** plus a rationale string. Nothing else is accepted.
- **Gate (all must pass):**
  1. JSON Schema validation of the patched policy.
  2. Bounds: no cap may increase > 20 %/day; immutable keys (`kill_switch`, authority checks, `max_daily_loss_usd` ceiling, signer caps) untouchable.
  3. Diff limit: ≤ 8 keys changed per night.
  4. Calibration rule from §6.4.
  5. **Replay:** deterministic re-run of the last 3 days of ledger states under the candidate policy (`replay.ts`); candidate must beat incumbent on realized-net-after-tips with ≥ 30 decisions, else reject.
  6. Write as `policy_v{N+1}.json`, atomically swap symlink, keep 30 versions; `/policy` and `/rollbackpolicy <v>` Telegram commands.
- Every proposal, accepted or rejected, is logged to `agent_decisions` with the full patch and gate verdict. **This replaces `parameter-optimizer.ts`'s ungated mutation model** for the Solana loop.

### 6.7 Observability (Imperative #6)
Reuse incidents, heartbeats, Telegram. New agent-readable metrics in `system_state` (JSON):
`solana_tick_latency_p50/p95`, `jev_latency_p50/p95`, `jev_error_rate_5m`, `brier_7d_by_question`, `ece_7d`, `fill_slippage_bps_p50`, `tip_spend_usd_24h`, `policy_version`, `last_gate_verdict`, `positions_open`, `daily_realized_usd`.
Each has a phase-aware threshold (paper vs live) and an incident on breach. A metric that never fires in 14 days gets its threshold recalibrated or gets deleted (CLAUDE.md enforcement rule).

## 7. Delivery plan (gates, not dates)

| Node | Deliverable | Gate to next |
|---|---|---|
| **S0** | `jev-client.ts` on `@typesafe-ai/sdk` (Node 20+, `TYPESAFE_API_KEY` server-side, model pinned to `jev-1.13.0` once thresholds are tuned) + **contract test** against the live API: schema, latency p50/p95 over 100 calls, error classes, 1,200 req/min budget vs. our tick load. All questions and thresholds in one constants file per TypeSafe's guidance. | Test passes; measured latency committed to `docs/specs/JEV_API_CONTRACT.md` |
| **S1** | Box bootstrapped (§5.2); `state-collector` running paper, writing raw features for 20 tokens; heartbeats visible in `/health` | 24 h zero-gap collection |
| **S2** | Bucketizer + ledger + Jev decisions in **shadow** (log only, no intents) | 48 h; first Brier/ECE report |
| **S3** | Policy engine + paper executor (Jupiter quotes both sides); `/policy` command | 7 days paper, ≥ 100 decisions, Brier < 0.25 on `enter` |
| **S4** | Slow loop + gate + replay, running nightly on paper | 3 accepted nights, 0 gate bypasses, rollback exercised once |
| **S5** | Signer process + OS isolation + treasury sweep; live micro-size ($50 max position, $25 daily loss cap) | 20 live fills; fill slippage p50 < policy cap; realized net > 0 after tips |
| **S6** | Scale per replay-validated policy only | Never by hand |

Fix the `/golive` shadowing bug before S5 regardless — it is the same class of gate failure.

## 8. Port-back to NeroFlash (independent of Solana; do this regardless)

1. **Slow loop for the Probability Brain:** nightly Fable proposal → JSON patch to a new `brain-policy.json` (replacing the constants in `scorer.ts` and env-driven thresholds in `config.ts`) → same gate (§6.6) with replay over `route_decisions` + `trades`. Serves Imperative #4 and rule 9 (metrics with lifecycle).
2. **Retire or gate `parameter-optimizer.ts`.** Today it changes flash size and min-profit every 15 min with no rollback and no evidence bar.
3. **Signer isolation:** move `DEPLOYER_PRIVATE_KEY` out of the scanner process into the same signer pattern (§6.5). The scanner already talks to third-party RPCs with the key in memory.
4. **Fix `/golive` double registration** (`telegram-bot.ts:886` vs `:1102`).
5. **Create `memory/`** or delete the CLAUDE.md rules that reference it.
6. **Move `data/` out of the checkout** on the VPS (P1 HEAD drift).

## 9. Sources
- **Primary (operator-supplied brief of docs.typesafe.ai, 2026-09-23):** `POST /v1/systemone`; `state` string/object/array (text only); `questions` map of `choice` (≤255 options) / `score` (2–10 levels) / `noul`; answers carry `probabilities` + `confidence` (choice, score) or `noul` 0–1; `jev-1.13.0` (`jev-latest` alias), $0.042/M input, output free, 1,200 req/min, 250k tok/s, 64k context; no fine-tuning; SDKs `@typesafe-ai/sdk` and `typesafe-sdk`; documented jaggedness: literal reading, no math, weak on raw numbers, adversarial state moves answers, confidence ≠ correctness.
- Secondary: OpenRouter community guide, Pydantic AI model page, Cloudflare AI model page, DEV Community guide, jevmodel.org (search index only).
- Latency 70–500 ms, "193× faster / 445× cheaper" claims: Tom's Hardware coverage of the TypeSafe launch.
- The article: x.com/alexsssaint/status/2102420062023946602 (screenshot only; body unreadable at 105 px).
- Gemini export 2026-09-23 (reviewed, corrected in §3).

## 10. Rev 2 — What Jev actually is, and what that changes (2026-09-24)

Read after the operator supplied the TypeSafe implementation brief.

1. **Jev is a general-purpose semantic judge, not a market model.** It is trained to make "gut-check" judgments a knowledgeable person could make in seconds, over text. It has never seen a fill, a rug, or a Jito auction. When it answers `buy 0.11 / sell 0.08 / hold 0.81` to `"thin bot_war pumping violent ..."`, it is reading the *connotation of those English words* against the `criteria` text. The intelligence in the article's loop is therefore in three places, none of them Jev: the bucketizer that chooses the words, the `criteria` text that maps words to actions, and the nightly model that rewrites that text. **Jev is a fuzzy rules engine that generalizes across word combinations the rules never enumerated.** That is useful. It is not "AI that learned to trade."
2. **Consequence for the slow loop:** rewriting `instructions`/`criteria` changes the meaning of every past decision under the same state string. Every accepted rewrite must therefore (a) be replayed against the raw ledger before acceptance (§6.6 step 5) and (b) reset the calibration window. Without replay, the article's loop is un-measurable drift dressed as learning.
3. **Consequence for calibration:** the only calibrated probability you will ever have is one fitted on your own outcomes. Plan: once the ledger holds ≥300 labeled decisions, fit a logistic regression / gradient-boosted classifier on the *same bucketed features* and compare it to Jev by Brier on a holdout. Route weight to whichever is better per state bucket. Jev is the day-1 prior; your fitted model is the posterior. This is TypeSafe's own recommendation ("feed probabilities into a classical ML model as features").
4. **Where Jev is uniquely strong for this bot:** text. Token name, description, socials, and dev messages are text; a numeric model cannot read them. Nouls like "does `token.description` promise guaranteed returns?", "is `token.name` a spoof of a listed asset?", "do `socials` and `description` describe the same project?" are exactly the "atomic literal question" shape the docs recommend. Caveat from the docs: adversarial text in state moves answers, so these are **ranking inputs after deterministic filters**, never the filter itself.
5. **Batching:** all questions over one token go in one request (parallel, ~100 ms). Different tokens are different states; send concurrently, one request each. 20 tokens × 5 s tick = 240 req/min, well under 1,200. Do not stuff 20 tokens into one state; the docs flag "large irrelevant state" as an accuracy killer.
6. **Speed, re-derived from first principles (operator pushed back, correctly):** speed is a *threshold* relative to the decay half-life of the signal, not a scaling factor. Atomic arb: half-life ≈ 1 block; you lose to colocated searchers at any VPS latency, which is what six months of NeroFlash data shows. Memecoin momentum: half-life ≈ minutes; a 5 s decision tick clears the threshold, and every millisecond after that is spent at the **execution stage**: land in the next 1–2 slots at the quoted price (Jito bundle, tip from fee estimate, dynamic slippage cap, staked RPC connection) and never be stale on an exit (event-driven wake on a held position's price move). That is where speed is critical and where the budget goes. Faster decisions than the signal half-life buy nothing; slower execution than 1–2 slots loses everything.
7. **Speed of learning is the speed that compounds.** Two trades a day is 60 labeled outcomes a month, too few to calibrate a 12-token state. Target 20–50 decisions/day at small size (more tokens tracked, smaller position) so the nightly loop has statistical power within a week, not a quarter.
