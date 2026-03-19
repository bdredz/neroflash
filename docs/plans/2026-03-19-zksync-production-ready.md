# ZKsync Scanner — Production Ready Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the ZKsync scanner fully operational and production-ready — collecting data, evaluating routes, and recording paper trades 24/7.

**Architecture:** The polling infrastructure (pool-monitor, factory-monitor) already exists and works. The blockers are: (1) Chainlink ZKsync heartbeat is 24 hours, not 27 min — making price feed appear stale, blocking ALL route evaluation; (2) Only 1 DEX (SyncSwap) is configured — no cross-DEX arbitrage possible; (3) Duplicate pairs in DB from buggy seeding; (4) Need verified Mute.io + PancakeSwap V2 as second/third DEXes.

**Tech Stack:** TypeScript, viem, better-sqlite3, PM2, Chainlink oracles

---

## Diagnostic Summary

| Issue | Root Cause | Impact |
|-------|-----------|--------|
| Price feed "stale" → 0 routes evaluated | Chainlink ZKsync heartbeat = 86,400s (24h), `PRICE_MAX_AGE_MS` default = 1,800,000ms (30min) | **BLOCKER** — scanner cannot evaluate ANY routes |
| 0 profitable routes found | All pairs are SyncSwap/SyncSwap (same DEX both sides) | **BLOCKER** — no cross-DEX arb opportunity exists |
| 4 duplicate USDC.e/WETH pairs | Seeding script ran multiple times, dedup check uses wrong column | Data quality issue |
| token_in uses USDC.e (0x3355df...) not native USDC (0x1d17...) | SyncSwap factory returned bridged USDC pool | Not a bug per se, but need both |

## Verified DEX Addresses (ZKsync Era Mainnet)

| DEX | Router | Factory | Status |
|-----|--------|---------|--------|
| SyncSwap | 0x2da10A1e27bF85cEdD8FFb1AbBe97e53391C0295 | 0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb | ✅ Already configured |
| Mute.io (Koi Finance) | 0x8B791913eB07C32779a16750e3868aA8495F5964 | 0x40be1cBa6C5B47cDF9da7f963B6F761F4C60627D | ⏳ To add |
| PancakeSwap V2 | 0x5aEaF2883FBf30f3D62471154eDa3C0c1b05942d | 0xd03D8D566183F0086d8D09A84E1e30b58Dd5619d | ⏳ To add |
| SpaceFi | 0xbE7D1FD1f6748bbDefC4fbaCafBb11C6Fc506d1d | 0x0700fb51560CfC8F896B2c812499D17c5B0bf6A7 | ⏳ To add |

---

### Task 1: Fix per-chain price staleness

The `PRICE_MAX_AGE_MS` is a single global value (default 30 min). ZKsync Chainlink heartbeat is 24 hours. Need to make it per-chain.

**Files:**
- Modify: `shared/src/types.ts` — add `priceMaxAgeMs` to ChainConfig
- Modify: `shared/src/constants.ts` — set per-chain values
- Modify: `scanner/src/config/chains.ts` — set per-chain values
- Modify: `shared/src/pricing/price-service.ts` — use chain-specific max age
- Modify: `scanner/src/runtime/route-processor.ts` — use chain-specific max age in guardrails

### Task 2: Add DEX configs for Mute.io, PancakeSwap V2, SpaceFi

**Files:**
- Modify: `scanner/src/config/dexes.ts` — add hardcoded Mute.io, PancakeSwap V2, SpaceFi entries with verified addresses (all V2 Sync events)

### Task 3: Clean duplicate pairs + re-seed with cross-DEX pairs

**Files:**
- Modify: `scripts/seed-zksync-pairs.ts` — fix dedup, add cross-DEX pair generation (SyncSwap × Mute.io, SyncSwap × PancakeSwap, etc.)
- VPS: Delete duplicate rows, re-run seeding

### Task 4: Build + test all packages

### Task 5: Review Codex Probability Brain changes

### Task 6: Deploy to VPS + verify end-to-end

### Task 7: Housekeeping

---

## Success Criteria

- [ ] ZKsync scanner runs in PM2 with status `online`
- [ ] Price feed NOT marked stale (24h heartbeat accommodated)
- [ ] Cross-DEX pairs seeded (SyncSwap × Mute.io, etc.)
- [ ] No duplicate pairs in DB
- [ ] Route evaluation logs show routes being scanned
- [ ] `/health` shows ZKsync 🟢
- [ ] `/audit` shows no ZKsync failures
- [ ] Base and Arbitrum scanners continue working unchanged
