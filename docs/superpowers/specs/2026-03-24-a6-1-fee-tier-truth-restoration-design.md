# A6.1 — Fee-Tier Truth Restoration and Proof

> Atomic node spec. Read this before implementing any A6.1 changes.
> Created: 2026-03-24

---

## Frame

A6.1 is a **truth-restoration node**, not a feature build, optimization, or minimal patch.

The zero-trust success criteria require truthful quotes, truthful failure reasons, and truthful route-family attribution. A corrupted fee value at the pool-load boundary violates all three. This node restores fee truth and proves the restoration end-to-end.

## Context

- A5 proved flash amount is not the controlling variable: ~1.29% round-trip loss at all sizes, proportional.
- A5 explicitly named fee-tier analysis as one of three operator-approved next paths.
- The repo's seeding infrastructure already discovers V3 pools at multiple fee tiers (100, 500, 3000, 10000 bps).
- The runtime pipeline is structurally fee-aware downstream of pool loading.
- **But runtime pool loading overwrites actual pool fee with a DEX default (30 bps for all V3 DEXes).**

That makes this a success-criteria breach, not a cosmetic bug.

## Root Cause: Fee Truth Corruption

### Chain of Custody (Verified)

| # | Stage | File:Line | Fee Value | Status |
|---|-------|-----------|-----------|--------|
| 1 | Discovery | `infra/seed-pairs.ts:109-125` | Explicit fee passed to `getPool(tokenA, tokenB, fee)` for 100/500/3000/10000 | **OK** — fee truth present, pool address uniquely encodes fee tier |
| 2 | DB storage | `pairs` table | Pool addresses stored. Fee tier implicit in address, not stored explicitly | **Neutral** — not the corruption boundary, but fee not persisted |
| 3 | Runtime load | `scanner/src/runtime/scanner-setup.ts:37,44` | `feeBps: dexA.defaultFeeBps` — always 30 for V3 DEXes | **CORRUPTION BOUNDARY** — actual fee replaced with DEX default |
| 4 | Pool state | `scanner/src/core/pool-monitor.ts:281` | Copies `pool.feeBps` from MonitoredPool | Inherits corruption |
| 5 | Heuristic sim | `scanner/src/core/swap-simulator.ts:45` | `applyLinearFee(amountIn, feeBps)` — uses 30 bps for all V3 pools | Wrong output: up to 50 bps pessimistic round-trip for 5 bps pools |
| 6 | Step build | `scanner/src/core/route-finder.ts:444` | `fee: pool.feeBps * 100` — produces 3000 instead of actual | Carries wrong fee into SwapStep |
| 7 | Native quoter | `scanner/src/execution/native-quoter.ts:119-124` | Passes `fee` to V3 `quoteExactInputSingle` — V3 quoter uses fee to **select which pool** | Quotes against wrong pool entirely |
| 8 | TX builder | `scanner/src/execution/tx-builder.ts:67` | `...step` spread includes `fee` into ArbParams calldata | Execution targets wrong pool |

### Why This Is Worse Than Wrong Math

The V3 quoter and on-chain router don't just apply a fee percentage — they use the `fee` parameter to **route to a specific pool contract**. Fee 3000 = the 30 bps pool. Fee 500 = the 5 bps pool. These are different contracts with different liquidity, different prices, different tick states.

So the contamination isn't "slightly wrong simulation" — it's "quoting and executing against the wrong pool entirely" for any pool whose actual fee tier differs from the DEX default.

### Scope of Corruption

- **Affected**: All `univ3`-family quoter calls — Uniswap V3 (Base), Uniswap V3 (Arbitrum), Aerodrome Slipstream (Base)
- **Not affected**: Camelot/Algebra on Arbitrum — the Algebra quoter does not take a `fee` input parameter; fee is determined by the pool itself

## A6.1 Objective

Restore and prove fee-tier truth preservation across the existing direct cross-DEX route family, then measure whether truthful fee-tier routes change funnel progression.

## Atomic Variable

Only one variable class changes: **fee truth at the runtime-load boundary**.

### Allowed

- Restore actual pool fee from authoritative on-chain source
- Add telemetry proving fee truth survives end-to-end
- Observe whether truthful fee tiers change funnel behavior

### Not Allowed

- New route family (no same-DEX cross-fee-tier arb)
- New admission path or secondary gate
- Schema migration
- Pair universe expansion
- Strategy expansion
- Heuristic threshold changes
- Gas/latency/security side quests
- Cohort framework (unless verification forces it)

## Execution Order

### A6.1.a — Canonical Fee Truth Audit

**Before any code changes**, prove the corruption with runtime evidence.

Pick one canonical non-default-fee V3 pool from the current direct family (e.g., WETH/USDC on Base at 500 fee tier, if it exists on-chain).

For that pool, record with evidence:

1. **Discovered pool address** — from `seed-pairs.ts` factory query
2. **On-chain `fee()`** — query pool contract directly
3. **Runtime loaded `feeBps`** — what `seedPools()` assigns
4. **PoolState.feeBps** — what the registry stores
5. **`buildStep().fee`** — what the route step carries
6. **Native quoter input `fee`** — what `quoteStep()` receives
7. **Calldata `fee`** — what `buildArbTx()` encodes

**Pass**: all seven boundaries carry the same fee value.
**Fail**: first mismatch identifies the actual corruption boundary.

Expected result: mismatch at boundary 3 (runtime load).

### A6.1.b — Fee Truth Restoration

Repair **only** the corruption boundary. Three sub-changes, one purpose.

**Change 1: Resolve actual V3 pool fee at load time**

File: `scanner/src/runtime/scanner-setup.ts`

For V3-family pools (`dex.monitorModel === 'v3'` or `dex.type === 'v3' | 'slipstream'`), query the pool contract's immutable `fee()` function to get the actual fee tier. Use that value instead of `defaultFeeBps`.

- Authoritative source: on-chain `pool.fee()` (uint24, immutable)
- One RPC call per V3 pool at startup (bounded: current pool count ~20)
- Fallback: if RPC fails, use `defaultFeeBps` and log a warning with `feeSource: 'default_fallback'`
- `seedPools()` becomes async to support on-chain queries
- For Camelot/Algebra pools: continue using `defaultFeeBps` (quoter handles fee internally)

**Change 2: Startup fee audit log**

After pool loading, emit a `pool_fee_audit` log event per V3 pool:
- `poolAddress`
- `dexName`
- `loadedFeeBps`
- `feeSource` (`'on_chain'` or `'default_fallback'`)
- `chainName`

This provides runtime evidence that fee truth was restored.

**Change 3: Per-leg fee telemetry in route diagnostics**

Add `entryPoolFeeBps` and `exitPoolFeeBps` to:
- `pre_ladder_direct_rejected` log event (in `route-finder.ts:logDirectRejection`)
- `route_scan_summary` log event — add `feeVariantPoolsMonitored` count

These fields already exist in the route's step objects; this surfaces them in diagnostic logs for A6.1 attribution.

### A6.1.c — Paper Runtime and Classification

After truth restoration, deploy paper-only:

1. Restart scanners on both Base and Arbitrum with `--paper`
2. Verify `pool_fee_audit` log shows non-default fee tiers loaded from on-chain
3. Observe `route_scan_summary`:
   - Do `directCandidatePairs` increase? (more pool combinations available)
   - Do any routes now pass pre-ladder (`directProfitable > 0`)?
4. Observe `size_ladder_band` — do fee-variant routes reach ladder?
5. Observe `simulation_result` — do any reach exact sim?
6. Collect evidence for 30+ minutes minimum
7. Capture evidence artifact with timestamps, commit SHA, log excerpts

## Exact Files Touched

| File | Change | Purpose |
|------|--------|---------|
| `scanner/src/runtime/scanner-setup.ts` | Make `seedPools` async; query `pool.fee()` for V3 pools via `Promise.all` (parallelized, not serialized); add startup `pool_fee_audit` log. The async change is for RPC fee queries only — the existing `void monitor.addPool(...)` fire-and-forget pattern remains unchanged. | Restore fee truth at corruption boundary |
| `scanner/src/index.ts` | `await seedPools(...)` + add `feeVariantPoolsMonitored` to `route_scan_summary` log (sourced from `RouteScanStats`) | Accommodate async seed + surface fee-variant telemetry |
| `scanner/src/core/route-finder.ts` | Add `entryPoolFeeBps`/`exitPoolFeeBps` fields to `RejectedDirectCandidate` interface and `createRejectedDirectCandidate` factory function; surface them in `logDirectRejection`. Add `feeVariantPoolsMonitored` to `RouteScanStats`. | Telemetry attribution |

No other files change. Everything downstream already carries fee correctly once the source is truthful.

## What Does NOT Change

| Invariant | Preserved |
|-----------|-----------|
| Route family = direct | Yes |
| Pair family = current WETH/USDC | Yes |
| Admission flow = single pipeline, no secondary paths | Yes |
| Pre-ladder gate = `secondOutput <= flashAmount` | Yes |
| Ladder = same bands, same native quoter | Yes |
| Sim = same calldata builder, same `eth_call` | Yes |
| PnL fields = paper `actualPnl=0`, `simulatedExecutablePnl` for paper | Yes |
| Brain = shadow mode | Yes |
| No schema migration | Yes |
| No new route family | Yes |

## Success Criteria

A6.1 passes only if all of the following are true:

| Criterion | Evidence Required |
|-----------|-------------------|
| Authoritative pool fee sourced from chain | `pool_fee_audit` log shows `feeSource: 'on_chain'` for V3 pools |
| Runtime pool state preserves that exact fee | `pool_fee_audit` log `loadedFeeBps` matches on-chain `fee()` |
| Route enumeration uses that exact fee | `pre_ladder_direct_rejected` logs show correct per-leg fee |
| Quote requests use that exact fee | Native quoter receives correct `fee` (traced from step) |
| Calldata uses that exact fee | Encoded ArbParams carry correct step fee (traced from step → tx-builder spread) |
| Telemetry exposes fee per leg | `entryPoolFeeBps`/`exitPoolFeeBps` in rejection and route logs |
| Downstream economics reevaluated under truthful fees | At least one scan cycle completes with corrected fee state |

### Strong Pass

- At least one fee-variant route reaches ladder or sim with positive band

### Weak Pass

- Fee-tier truth path proven active E2E, but economics remain negative for truthful decoded reasons
- Weak pass is still valuable: closes the blindspot question cleanly

### Fail

- Alternate-fee pools discovered but absent in runtime seed state
- Or seeded but not monitored
- Or monitored but not enumerated
- Or enumerated but fee metadata lost before quoting
- Or quoting works but telemetry doesn't distinguish fee-tier usage
- Or more than one system variable changed

## Exit Classifications

| Classification | Condition |
|---------------|-----------|
| `MINIMAL_SCOPE_UNLOCKED_TO_LADDER` | Fee-truthful routes reach ladder or sim with positive band |
| `MINIMAL_SCOPE_REACHED_NATIVE_BUT_NOT_SIM_PASS` | Ladder reached, sims fail truthfully |
| `STILL_NO_EDGE_AT_MINIMAL_SCOPE` | Fee truth restored, economics still structurally negative |
| `FEE_STRUCTURE_PRIMARY` | Fee-tier change materially improves gross edge (quantifiable delta from 30 bps control) |
| `MULTI_FACTOR` | Ambiguous attribution — e.g., external market shift or VPS condition change coincides with fee-tier restoration, making it impossible to isolate fee-tier as the sole variable |

## Cost Floor

Any route economics must be measured against:

```
requiredNet > flashFee + gasWorstCase + routePrivacyCost + safetyMargin
```

Fee-tier improvements are measured by **real executable net after full cost floor**, not gross quote vanity. A route that flips positive before costs but dies after is a false positive.

## Required Telemetry

For every scan cycle after restoration, existing + new fields:

- chain, experiment_id (`A6.1`)
- exact variable changed (`fee_truth_restoration`)
- unchanged controls (route family, pair family, ladder, sim path)
- pair family, router family
- candidate count, pre-ladder rejects
- routes reaching ladder, native provenance count
- sim attempt count, sim pass count
- dominant failure class
- median and best quoted gross edge
- median and best net after full cost floor
- **per-leg fee tier** (new)
- **fee source per pool** (new)
- commit SHA, scanner commands, timestamps

## Relationship to A6

| Node | Status | Description |
|------|--------|-------------|
| A6.1 | **THIS NODE** | Fee-tier truth restoration and proof |
| A6.2 | Blocked on A6.1 | One adjacent pair family, still direct, only if A6.1 fails |
| A6.3+ | Future | Same-DEX cross-fee-tier routes (new route family — separate node) |

## Evidence Requirements

A6.1 closeout requires:
- Canonical fee-truth audit artifact (A6.1.a)
- Commit SHA of restoration
- `pool_fee_audit` log excerpt showing on-chain fee resolution
- At least one `route_scan_summary` with fee-variant pools active
- Classification with linked evidence doc
- Stored in `docs/kb/trade-execution/evidence/`
