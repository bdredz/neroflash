
# NEROFLASH_PROBABILITY_BRAIN_IMPLEMENTATION_PLAN.md

## Purpose

This plan defines a single high-ROI upgrade for NeroFlash:

**Add a Probability Brain / route-fingerprint ranking layer that continuously learns which opportunities are actually worth acting on, which are only worth paper-trading, and which should be ignored or quarantined.**

This is not a generic “AI brain.”
This is a deterministic, data-driven selection and adaptation layer built to improve:

- win rate
- realized EV
- quality of paper-trading data
- capital efficiency
- speed to safe live rollout
- long-term autonomous scaling toward and beyond the $300/day milestone

This plan is deliberately aligned with the current NeroFlash build and its stated goals:
- production-faithful paper trading first
- high-quality data under real market conditions
- low latency
- high uptime
- explicit guardrails
- autonomous improvement over time

## Why this is the right upgrade

NeroFlash already has the skeleton of an adaptive system:
- scanner monitors pools and finds routes
- profitability layer decides whether a route clears economic thresholds
- tx builder / submitter execute or paper-log the opportunity
- ops agent computes KPIs
- pair lifecycle promotes/demotes opportunities
- parameter optimizer adjusts thresholds and sizing
- anomaly detector pauses when conditions deteriorate
- system state and heartbeats already exist in shared infrastructure

What it needs is a sharper layer that answers:

“Given all current evidence, how likely is this exact opportunity fingerprint to produce good real-world outcomes right now?”

The current system is mostly:
- pair-centric
- threshold-centric
- periodic

The Probability Brain should make it:
- opportunity-fingerprint-centric
- context-aware
- continuously adaptive

## Strategic objective

### Immediate objective
Improve paper-trading data quality and route selection quality by continuously ranking and filtering opportunities before paper/live acceptance.

### Mid-term objective
Use fingerprint-level historical performance to tighten route selection, reduce junk attempts, and prioritize the highest-probability route contexts.

### Long-term objective
Make NeroFlash a self-improving opportunity hunter that compounds its edge by learning:
- where profits are real
- when conditions are favorable
- which route families are fragile
- which chains/times/regimes deserve capital and attention

## Design principles

### 1. No LLM in the hot path
The Probability Brain must be fast, deterministic, and explainable.

Do not place a general-purpose LLM between detection and execution.

The hot path must remain:
- low-latency
- reproducible
- easy to debug
- numerically grounded

LLMs may be useful later for:
- offline summaries
- analyst-style postmortems
- hypothesis generation
- dashboard narratives

But not for real-time accept/reject decisions.

### 2. The brain is a ranking and gating layer, not a replacement architecture
The current scanner + route-finder + profitability + execution pipeline remains intact.

The Probability Brain sits between:
- route creation / opportunity detection
and
- final paper/live acceptance

### 3. Paper quality comes before live aggression
This brain should first improve:
- paper route ranking
- paper data value
- rejection quality
- route attribution
- intraday adaptation

Only after evidence proves it should it influence live gating.

### 4. Learn what to ignore
The edge is not only in finding opportunities faster.
The edge is also in:
- rejecting low-quality opportunities faster
- muting low-signal route clusters
- focusing compute and attention on high-EV contexts

### 5. Every decision must be explainable
For every accept / reject / deprioritize / quarantine decision, the system must log:
- the inputs used
- the score
- the reasons
- the policy threshold crossed
- the current regime context
- the relevant recent performance history

## What the Probability Brain is

The Probability Brain is a new decision layer that consumes opportunity metadata and recent system context, and outputs:
- accept_live
- accept_paper
- deprioritize
- reject
- quarantine_route_family
- quarantine_fingerprint
- explore_in_paper_only

It should not directly submit transactions.
It should influence the existing pipeline’s acceptance and prioritization behavior.

## What is a route fingerprint

A route fingerprint is a compact identity for an opportunity context.

### Candidate fingerprint dimensions
At minimum include:
- chain
- route type
- route source
- token pair / route asset family
- DEX path / pool combo
- hour bucket or time-of-day bucket
- volatility regime bucket
- gas regime bucket
- price confidence bucket
- price freshness bucket
- simulation confidence bucket
- maybe liquidity / slippage bucket

Example:
base | oracle_staleness | WETH/USDC | aerodrome->uniswapv3 | 14-18UTC | fast_market | low_gas | high_conf | fresh | sim_medium

A pair can be good in one context and terrible in another.

## Architecture fit with the current system

This upgrade should plug into the existing architecture:
PoolMonitor -> PriceRegistry -> RouteFinder -> Profitability -> ProbabilityBrain -> Paper/Live Gate -> TxBuilder/TxSubmitter -> Logging -> KPI/Brain Feedback

For paper mode, it should still build the same route path and tx metadata the live system would use, preserving production-faithful paper trading.

## High-level components

### 1. Opportunity Feature Extractor
Transforms each route/opportunity into a structured feature object.

Inputs:
- route
- chain
- route type
- route source
- token path
- pool addresses / dex path
- expected output / net profit
- gas estimate
- flash size
- price freshness
- price confidence
- current volatility proxy
- current gas regime
- recent route-family performance
- recent fingerprint performance
- simulation confidence
- recent expected-vs-realized drift

Output:
A normalized OpportunityFeatures object used by the scorer.

### 2. Fingerprint Registry
A store of rolling performance history by route fingerprint.

Tracks:
- attempts
- paper accepts
- live accepts
- wins
- reverts
- realized pnl
- expected pnl
- gas spent
- avg drift
- avg detection latency
- avg tx build latency
- confidence distribution
- freshness distribution
- recent success streak / failure streak
- last active timestamp

Windows:
- short: 1h / 6h
- medium: 24h / 48h
- long: 7d

### 3. Regime Detector
A lightweight context classifier.

Start with:
- calm
- normal
- fast_market
- dislocated
- gas_spike
- price_feed_degraded
- rpc_degraded
- scanner_degraded

Inputs:
- price update velocity
- divergence frequency
- gas price
- rejection reason mix
- feed freshness
- heartbeat health
- recent detection density
- anomaly signals

### 4. Probability Scorer
A fast scoring function that outputs:
- probability-like quality score
- EV-adjusted score
- confidence in the score
- recommendation

Recommendation classes:
- accept_live
- accept_paper
- paper_explore_only
- deprioritize
- reject
- quarantine

Initial scoring approach:
Start with rule-based + weighted score.
No black-box ML model in phase 1.

### 5. Brain Policy Engine
Turns scores into system actions.

Examples:
- high score + high confidence + healthy regime -> allow for paper/live candidate
- medium score + limited evidence -> paper only
- poor score + poor recent drift -> deprioritize
- repeated underperformance -> quarantine fingerprint
- route family degrading system-wide -> throttle or quarantine family
- degraded feed / stale pricing -> block live, maybe allow labeled paper logging only

### 6. Exploration Controller
Allocates a controlled share of paper bandwidth to:
- new pools
- new fingerprints
- emerging route families
- changing regimes
- promising but under-sampled opportunities

Exploration should mostly happen in paper mode first.
Exploration budget should be bounded and logged.

### 7. Intraday Review Loop
A continuous stats reviewer.

Frequency:
Every 5 to 15 minutes.

Tasks:
- recompute top fingerprints
- recompute rejection reason mix
- detect route-family degradation
- detect emerging high-EV fingerprints
- adjust exploration budget
- adjust policy thresholds within allowed bounds
- update quarantine lists
- emit summary decisions

### 8. Brain Decision Ledger
Every brain action must be logged:
- timestamp
- policy version
- features summary
- fingerprint
- regime
- score
- threshold crossed
- action taken
- reason(s)
- whether the action later appeared correct

## High-impact use cases

### A. Improve paper data quality
The brain can label:
- high-quality paper opportunities
- exploratory paper opportunities
- degraded-context paper opportunities

### B. Reduce junk attempts
The brain can reject or deprioritize low-quality fingerprints before they consume attention and logging noise.

### C. Accelerate live readiness
Instead of graduating a whole pair or route family, NeroFlash can graduate only high-confidence fingerprints.

### D. Improve win rate
By shrinking the traded set toward high-quality contexts, win rate should increase.

### E. Improve realized EV
By avoiding thin and fragile fingerprints, net profitability per accepted route should improve.

### F. Improve capital efficiency
When live scaling begins, capital can be allocated to the best fingerprints, not just the loudest opportunities.

## Guardrails

### 1. The brain must not override paper/live fidelity work
This upgrade depends on:
- live pricing service
- explicit rejection reasons
- health visibility
- route-level metadata
- accurate expected-vs-realized logging
- production-faithful paper mode

If those are weak, the brain will learn from distorted data.

### 2. The brain must not control live money early
Initial phases should affect:
- ranking
- paper gating
- exploration
- quarantine recommendation
- observability

Live gating influence should be introduced only after stable paper evidence.

### 3. No hidden fallbacks
If scoring degrades because:
- feed health is bad
- features are missing
- drift data is incomplete
- DB access fails

the brain must fail into explicit safe behavior:
- paper only
- reject
- degrade
- pause influence

### 4. Quarantine must be reversible but not flimsy
Bad fingerprints should be quarantined with:
- explicit reason
- clear cooldown or review window
- recovery criteria

### 5. Exploration must be capped
Set hard budgets for exploratory paper actions and stricter budgets for anything that could influence live behavior.

### 6. Regime classification must stay simple at first
Start with coarse, measurable buckets.

### 7. Score explanations are mandatory
If the brain cannot explain a decision at the feature/reason level, it should not control live behavior.

## Data model changes

Create or extend tables:

### route_decisions
Stores every route decision before execution.

Suggested fields:
- id
- timestamp
- chain
- route_id or hash
- route_type
- route_source
- fingerprint
- features_json
- regime
- brain_score
- score_confidence
- decision
- rejection_reasons_json
- expected_profit_usd
- gas_cost_usd
- flash_amount
- policy_version

### fingerprint_stats
Rolling aggregates by fingerprint.

Suggested fields:
- fingerprint
- chain
- route_family
- attempts_1h
- attempts_24h
- wins_24h
- reverts_24h
- realized_pnl_24h
- expected_pnl_24h
- drift_24h
- avg_latency_ms
- avg_confidence
- last_seen_at
- quarantine_status
- quarantine_reason
- updated_at

### brain_actions
Records adaptation and policy actions.

Suggested fields:
- timestamp
- action_type
- fingerprint or route_family
- old_value
- new_value
- reason
- evidence_json
- policy_version

### Extend trade records
Ensure trades can be joined back to:
- fingerprint
- route source
- brain score at decision time
- regime at decision time

## Implementation phases

### Phase 0 — Preconditions and truth baseline
Do not start until the following exists or is being built:
- production-faithful paper-mode architecture
- live pricing service replacing hardcoded execution economics
- route-level metadata logging
- rejection reasons
- health visibility
- explicit degraded-mode behavior

Deliverables:
- confirm prerequisites in root status doc
- document any missing dependencies
- define initial route-fingerprint schema
- define score explanation format

### Phase 1 — Feature extraction and decision logging
Build:
- opportunity feature extractor
- fingerprint builder
- route decision logging
- route source tagging if not already present
- regime stub with minimal classifications
- data schema changes
- dashboards / queries for decision quality

In this phase, the brain does not control routing.
It only extracts, tags, logs, and observes.

### Phase 2 — Passive scoring and shadow ranking
Build:
- Probability Scorer v1
- policy thresholds
- score explanation system
- fingerprint stats rollups
- intraday review loop in passive mode

Behavior:
For each opportunity:
- compute brain score
- compute recommended action
- log recommendation
- do not yet let it override the existing acceptance path

### Phase 3 — Paper-mode influence
Allow the brain to influence:
- paper acceptance labels
- prioritization
- exploration routing
- quarantine recommendations
- route-family deprioritization

Guardrail:
The brain still does not directly control live execution.

### Phase 4 — Intraday adaptation
Build:
- active intraday review loop
- adaptive threshold tuning within bounded ranges
- route-family suppression
- fingerprint quarantine / recovery rules
- exploration budgeting

All adaptive actions must be:
- bounded
- logged
- reversible
- reviewable

### Phase 5 — Limited live influence
Requirements before enabling:
- strong paper evidence
- trustworthy feature logging
- score explanations working
- no hidden fallback paths
- stable regimes and quarantine logic
- operator visibility into brain decisions

Initial live use:
- block clearly low-quality live opportunities
- require minimum score for a tightly scoped live route family
- reduce live size for marginal fingerprints

### Phase 6 — Autonomous ranking and capital prioritization
Build:
- capital allocation by fingerprint quality
- route-family capacity budgets
- chain + route priority weighting
- stronger expected-vs-realized calibration
- long-term learning loops

## Scoring model v1

Start with a weighted, explainable score.

Example inputs:
Positive:
- fingerprint realized EV over recent window
- fingerprint win rate
- route-family realized quality
- chain recent performance
- high price confidence
- high price freshness
- low recent drift
- low revert rate
- healthy regime
- favorable time-of-day bucket

Negative:
- stale price
- low confidence
- large expected-vs-realized drift
- route-family degradation
- gas spike regime
- feed degraded regime
- repeated failures / reverts
- simulation confidence concerns
- low sample quality

Output:
- normalized brain score
- explanation array
- action recommendation
- score confidence

## KPI additions

Add:
- accept rate by fingerprint
- reject rate by fingerprint
- quarantine rate
- recovery rate
- exploration hit rate
- expected vs realized drift by fingerprint
- realized EV by fingerprint
- route-family false-positive rate
- route-family false-negative estimate
- brain recommendation accuracy
- score decile performance
- top-decile vs bottom-decile realized quality
- score confidence calibration
- adaptation actions per day
- rejection reason distribution
- regime-specific performance

## Alerts and operator visibility

Add summaries for:
- newly hot fingerprints
- quarantined fingerprints
- route families drifting badly
- score system degraded
- feature extraction failures
- feed-health impact on scoring
- sudden collapse in top-decile opportunity quality

Daily summary should answer:
- what fingerprints were best?
- what was quarantined?
- what changed intraday?
- what route families are improving?
- what route families are lying?

## Anti-patterns to avoid

Do not:
- put an LLM in the hot path
- call this AI and stop there
- let the brain learn from low-fidelity paper data
- allow unlogged threshold drift
- overfit to tiny sample sizes
- let one route family dominate just because it is noisy
- promote live behavior before passive and paper evidence exist
- use a black-box model with no score explanations

## Highest-ROI build order

1. finish paper-fidelity prerequisites if still incomplete
2. add route-fingerprint identity and decision logging
3. add passive scoring and shadow recommendations
4. evaluate score quality against real outcomes
5. let the brain influence paper routing and exploration
6. add bounded intraday adaptation
7. only then give the brain narrow live influence
8. eventually let it prioritize capital and attention

## Definition of success

This upgrade is successful when NeroFlash can:
1. fingerprint every opportunity context
2. explain why it accepted, rejected, or deprioritized it
3. prove that top-ranked fingerprints outperform low-ranked ones
4. improve paper-trading data quality
5. reduce junk route volume
6. identify and quarantine bad contexts quickly
7. promote only the highest-probability contexts toward live trading
8. continuously adapt intraday without becoming unstable
9. compound edge over time

## Final recommendation

Make the Probability Brain the next major strategic upgrade after production-faithful paper-mode fidelity work is in place.

Treat it as NeroFlash’s:
- opportunity-ranking engine
- rejection-intelligence engine
- exploration controller
- intraday adaptation loop
- future capital allocator

That is the killer upgrade.
