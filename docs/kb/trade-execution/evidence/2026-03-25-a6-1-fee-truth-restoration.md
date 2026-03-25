# A6.1 Evidence: Fee-Tier Truth Restoration

> Classification: **FEE_STRUCTURE_PRIMARY**
> Commit: `44a567c`
> Deployed: 2026-03-25 04:17 UTC
> Spec: `docs/superpowers/specs/2026-03-24-a6-1-fee-tier-truth-restoration-design.md`

---

## A6.1.a — Pre-Change Canonical Fee Truth Audit

Corruption proven on both chains before any code changes.

### Base (Uniswap V3 WETH/USDC)

| Fee Tier | Pool Address | On-chain `fee()` | feeBps | Runtime loaded | Corrupted |
|----------|-------------|------------------|--------|---------------|-----------|
| 100 | `0xb4CB800910B228ED3d0834cF79D697127BBB00e5` | 100 | **1** | 30 | **YES** |
| 500 | `0xd0b53D9277642d899DF5C87A3966A349A798F224` | 500 | **5** | 30 | **YES** |
| 3000 | `0x6c561B446416E1A00E8E93E221854d6eA4171372` | 3000 | 30 | 30 | no |
| 10000 | `0x0b1C2DCbBfA744ebD3fC17fF1A96A1E1Eb4B2d69` | 10000 | **100** | 30 | **YES** |

### Arbitrum (Uniswap V3 WETH/USDC)

| Fee Tier | Pool Address | On-chain `fee()` | feeBps | Runtime loaded | Corrupted |
|----------|-------------|------------------|--------|---------------|-----------|
| 100 | `0x6f38e884725a116C9C7fBF208e79FE8828a2595F` | 100 | **1** | 30 | **YES** |
| 500 | `0xC6962004f452bE9203591991D15f6b388e09E8D0` | 500 | **5** | 30 | **YES** |
| 3000 | `0xc473e2aEE3441BF9240Be85eb122aBB059A3B57c` | 3000 | 30 | 30 | no |
| 10000 | `0x42FC852A750BA93D5bf772ecdc857e87a86403a9` | 10000 | **100** | 30 | **YES** |

**Result: 6 of 8 V3 pools corrupted** — only 3000-tier pools were coincidentally correct.

---

## A6.1.b — Fee Truth Restoration

### Corruption boundary

`scanner/src/runtime/scanner-setup.ts:seedPools()` line 37/44 — `feeBps: dexA.defaultFeeBps` (always 30).

### Fix applied

`resolvePoolFeeBps()` queries on-chain `pool.fee()` for V3-family pools at startup via `Promise.all`. Camelot/Algebra pools skip RPC (dynamic fees, quoter handles internally). Falls back to DEX default on RPC failure.

### Post-deploy `pool_fee_audit` evidence

**Base:**
```
loadedFeeBps:1   feeSource:on_chain   pool:0xb4CB...  (was 30)
loadedFeeBps:5   feeSource:on_chain   pool:0xd0b5...  (was 30)
loadedFeeBps:30  feeSource:on_chain   pool:0x6c56...  (unchanged)
loadedFeeBps:100 feeSource:on_chain   pool:0x0b1C...  (was 30)
loadedFeeBps:30  feeSource:default_fallback  pool:0xcDAC... (Aerodrome Slipstream)
```

**Arbitrum:**
```
loadedFeeBps:5   feeSource:on_chain   pool:0xC31E...  (was 30)
loadedFeeBps:100 feeSource:on_chain   pool:0x7e5E...  (was 30)
loadedFeeBps:5   feeSource:on_chain   pool:0x641C...  (was 30)
loadedFeeBps:30  feeSource:on_chain   pool:0x17c1...  (unchanged)
loadedFeeBps:30  feeSource:default    pool:0xB102...  (Camelot - correctly skipped)
```

### Aerodrome Slipstream note

Slipstream pools show `feeSource: "default_fallback"` — the `fee()` call failed. Slipstream may use a different ABI signature for fee discovery (e.g., `tickSpacing`-based). This is a known gap for future investigation but does not affect the A6.1 classification since the primary V3 pools are correctly resolved.

---

## A6.1.c — Paper Runtime Observation

### `route_scan_summary` (Base, post-deploy)

```
cohort=baseline          pools=4  profitable=0  rejected=6  feeVariant=2  routes=0
cohort=a5_paper_experiment  pools=4  profitable=0  rejected=6  feeVariant=2  routes=0
```

- `feeVariantPoolsMonitored: 2` — confirms non-default fee pools are in the monitored universe
- `directProfitable: 0` — no routes pass pre-ladder
- `totalRoutes: 0` — no routes reach ladder

### `pre_ladder_direct_rejected` (Base, post-deploy, with fee tiers)

| Entry Pool | Exit Pool | entryFeeBps | exitFeeBps | Loss (wei) | Loss % |
|-----------|----------|------------|-----------|-----------|--------|
| 0xd0b5 (5 bps) | 0xb4CB (1 bps) | 5 | 1 | -1,154,308,925,359,063 | **~0.050%** |
| 0xb4CB (1 bps) | 0x6c56 (30 bps) | 1 | 30 | -3,217,866,120,693,953 | **~0.139%** |
| 0xb4CB (1 bps) | 0xd0b5 (5 bps) | 1 | 5 | -1,621,954,706,542,273 | **~0.070%** |

### `pre_ladder_direct_rejected` (Arbitrum, post-deploy, with fee tiers)

| Entry Pool | Exit Pool | entryFeeBps | exitFeeBps | Loss (wei) | Loss % |
|-----------|----------|------------|-----------|-----------|--------|
| 0x641C (5 bps) | 0x42161 (1 bps) | 5 | 1 | -1,442,914,404,044,530 | **~0.062%** |
| 0x6f38 (1 bps) | 0xC696 (5 bps) | 1 | 5 | -1,091,314,545,014,101 | **~0.047%** |
| 0xC696 (5 bps) | 0x6f38 (1 bps) | 5 | 1 | -1,685,107,842,607,289 | **~0.073%** |

### Key quantitative finding

| Metric | A5 (pre-fix, 30+30 bps default) | A6.1 (truthful, best combo 1+5 bps) | Delta |
|--------|--------------------------------|--------------------------------------|-------|
| Heuristic round-trip loss | ~1.29% | ~0.047-0.073% | **~95% reduction** |
| Routes past pre-ladder | 0 | 0 | No change |
| Ladder events | 0 | 0 | No change |
| Sim attempts | 0 | 0 | No change |

---

## Classification: `FEE_STRUCTURE_PRIMARY`

**Rationale:**

Fee-tier truth restoration materially improved gross edge:
- The best fee-tier combination (1 bps + 5 bps) reduces heuristic round-trip drag from ~1.29% to ~0.047-0.073%
- This is a **~95% reduction** in the observed loss from A5
- The improvement is directly attributable to correcting the fee value (single variable change)

However, routes **still do not pass pre-ladder** because:
- Even at 0.047-0.073% loss, the heuristic `secondOutput` is still `<= flashAmount`
- The remaining drag is likely real pool price spread, not fee contamination
- No ladder events, no native quotes, no sim attempts occurred

**Why not `STILL_NO_EDGE_AT_MINIMAL_SCOPE`:**
The economics are dramatically improved — a 95% reduction in drag is a material change even though the sign hasn't flipped. The fee structure was clearly the primary contributor to the observed A5 loss, which is exactly what A6.1 was designed to test.

**Why not `MINIMAL_SCOPE_UNLOCKED_TO_LADDER`:**
No routes reached the ladder. The funnel remains blocked at pre-ladder.

---

## Success Criteria Evaluation

| Criterion | Met? | Evidence |
|-----------|------|---------|
| Authoritative pool fee sourced from chain | **YES** | `pool_fee_audit` logs with `feeSource: "on_chain"` |
| Runtime pool state preserves fee | **YES** | `loadedFeeBps` matches on-chain `fee()` |
| Route enumeration uses correct fee | **YES** | `entryPoolFeeBps`/`exitPoolFeeBps` in rejection logs |
| Quote requests use correct fee | **INFERRED** | Step `fee = pool.feeBps * 100` (code-verified, no native quotes reached) |
| Calldata uses correct fee | **INFERRED** | `...step` spread in tx-builder (code-verified, no sims reached) |
| Telemetry exposes fee per leg | **YES** | `entryPoolFeeBps`/`exitPoolFeeBps` in `pre_ladder_direct_rejected` |
| Downstream economics reevaluated | **YES** | 10+ scan cycles completed with corrected fee state |

**Overall: WEAK PASS with FEE_STRUCTURE_PRIMARY classification**

Fee-tier truth path proven active E2E through heuristic simulation. Economics materially improved (~95% drag reduction) but still structurally negative at the heuristic stage. No routes reached ladder, native quoter, or exact sim — so those downstream stages are code-verified but not runtime-verified.

**Weak pass is still valuable**: it closes the A5 blindspot question ("is the ~1.29% loss partly fee-structure bound?") with a definitive YES.

---

## Next Steps (operator decision)

1. **A6.2**: Adjacent pair family expansion (if operator chooses to explore wider)
2. **Market timing**: The remaining ~0.05% drag may flip positive during higher-volatility periods
3. **Aerodrome Slipstream fix**: Investigate `fee()` ABI difference for Slipstream pools
4. **Cross-DEX routes**: The current data shows same-DEX routes (Uniswap V3 ↔ Uniswap V3). Cross-DEX combinations (Uniswap V3 ↔ Aerodrome) with corrected fees may show different economics
