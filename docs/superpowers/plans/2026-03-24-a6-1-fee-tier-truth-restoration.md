# A6.1 Fee-Tier Truth Restoration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore authoritative pool fee truth at the runtime-load boundary so all downstream pipeline stages (heuristic sim, route building, native quoting, calldata encoding) operate on correct V3 fee tiers.

**Architecture:** The corruption boundary is `scanner-setup.ts:seedPools()` which stamps every V3 pool with `dex.defaultFeeBps` (always 30) instead of the pool's actual on-chain fee. The fix queries each V3 pool's immutable `fee()` function at startup and passes the real value. No other pipeline code changes — downstream already propagates `feeBps` faithfully.

**Tech Stack:** TypeScript, viem (public client `readContract`), pino structured logging, Node.js built-in test runner.

**Spec:** `docs/superpowers/specs/2026-03-24-a6-1-fee-tier-truth-restoration-design.md`

---

## File Map

| File | Action | Responsibility |
|------|--------|---------------|
| `scanner/src/runtime/scanner-setup.ts` | Modify | Make `seedPools` async (signature: `monitor, chainConfig, logger`); add `resolvePoolFeeBps` utility; query `pool.fee()` for V3 pools; emit `pool_fee_audit` log |
| `scanner/src/index.ts` | Modify | `await seedPools(monitor, chain, logger)`; add `feeVariantPoolsMonitored` to `route_scan_summary` log |
| `scanner/src/core/route-finder.ts` | Modify | Add `entryPoolFeeBps`/`exitPoolFeeBps` to `RejectedDirectCandidate` interface + factory; surface in `logDirectRejection`; add `feeVariantPoolsMonitored` to `RouteScanStats` |
| `scanner/src/runtime/scanner-setup.test.ts` | Create | Unit tests for `resolvePoolFeeBps` + integration test for `seedPools` fee passthrough |

---

## Task 0: A6.1.a — Pre-Change Canonical Fee Truth Audit

**Files:** None — evidence-only task.

Before any code changes, prove the corruption exists with runtime evidence at all boundaries.

- [ ] **Step 1: Query on-chain fee for a known non-default V3 pool**

Use the Uniswap V3 factory on Base to find WETH/USDC pools at each fee tier, then query `fee()` on a non-3000 tier pool:

```bash
cd /Users/messhirbush/Projects/web3/neroflash && npx tsx -e "
import { createPublicClient, http } from 'viem';
const client = createPublicClient({ transport: http(process.env.BASE_HTTP_RPC || 'https://base-mainnet.g.alchemy.com/v2/' + process.env.ALCHEMY_API_KEY) });
const FACTORY_ABI = [{ inputs: [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }], name: 'getPool', outputs: [{ type: 'address' }], stateMutability: 'view', type: 'function' }] as const;
const FEE_ABI = [{ inputs: [], name: 'fee', outputs: [{ name: '', type: 'uint24' }], stateMutability: 'view', type: 'function' }] as const;
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
for (const tier of [100, 500, 3000, 10000]) {
  const addr = await client.readContract({ address: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD', abi: FACTORY_ABI, functionName: 'getPool', args: [WETH, USDC, tier] });
  if (addr !== '0x0000000000000000000000000000000000000000') {
    const onChainFee = await client.readContract({ address: addr, abi: FEE_ABI, functionName: 'fee' });
    console.log('tier:', tier, 'pool:', addr, 'fee():', Number(onChainFee), '=', Number(onChainFee)/100, 'bps');
  } else {
    console.log('tier:', tier, 'pool: NONE');
  }
}
"
```

Expected: At least one pool at a non-3000 tier exists and its `fee()` returns the matching tier value.

- [ ] **Step 2: Verify current runtime loads default fee**

Check the VPS logs for the pool addresses discovered above:

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 "grep -o 'feeBps\":[0-9]*' /home/ubuntu/logs/scanner-base-out.log | sort | uniq -c | sort -rn | head -10"
```

Expected: All V3 pools show `feeBps:30` regardless of actual fee tier — confirming the corruption.

- [ ] **Step 3: Record audit artifact**

Document: pool address, on-chain `fee()` value, runtime `feeBps` value. This is the baseline evidence. Save it mentally for the final evidence doc (Task 5 Step 7).

---

## Task 1: Add `resolvePoolFeeBps` utility to `scanner-setup.ts`

**Files:**
- Create: `scanner/src/runtime/scanner-setup.test.ts`
- Modify: `scanner/src/runtime/scanner-setup.ts`

- [ ] **Step 1: Write the failing test for `resolvePoolFeeBps`**

Create `scanner/src/runtime/scanner-setup.test.ts`:

```typescript
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";

describe("resolvePoolFeeBps", () => {
  it("should return on-chain fee for v3 monitor model (non-camelot)", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => 500n)
    };
    const result = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(result.feeBps, 5); // 500 / 100 = 5 bps
    assert.equal(result.feeSource, "on_chain");
    assert.equal(mockClient.readContract.mock.callCount(), 1);
  });

  it("should return default fee for v2 monitor model", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const result = await resolvePoolFeeBps(
      null as any,
      "0xabc",
      "v2",
      "v2",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default");
  });

  it("should skip RPC and return default for camelot type (even though monitorModel=v3)", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => 500n)
    };
    const result = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "camelot",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default");
    // Must NOT have called RPC — Camelot uses dynamic fees, no fee() function
    assert.equal(mockClient.readContract.mock.callCount(), 0);
  });

  it("should fallback to default on RPC error for v3", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => { throw new Error("RPC timeout"); })
    };
    const result = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default_fallback");
  });

  it("should fallback to default when client is null for v3", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const result = await resolvePoolFeeBps(
      null as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default_fallback");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm run build --workspace=scanner 2>&1 | tail -5`
Expected: Compilation error — `resolvePoolFeeBps` does not exist.

- [ ] **Step 3: Implement `resolvePoolFeeBps` in `scanner-setup.ts`**

Add to the existing imports at the top of `scanner/src/runtime/scanner-setup.ts`:

```typescript
import { createPublicClient, http, type PublicClient, type Address } from 'viem';
```

Add before the `seedPools` function (around line 27):

```typescript
const V3_POOL_FEE_ABI = [
  {
    inputs: [],
    name: 'fee',
    outputs: [{ name: '', type: 'uint24' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

export type FeeSource = 'on_chain' | 'default' | 'default_fallback';

export interface ResolvedFee {
  feeBps: number;
  feeSource: FeeSource;
}

/**
 * Resolve authoritative fee for a pool.
 *
 * V3-family pools (excluding Camelot/Algebra): query immutable fee() on-chain.
 * On-chain fee() returns uint24 (e.g. 500 = 0.05% = 5 bps).
 *
 * Camelot/Algebra pools: skip RPC (they use dynamic fees and the Algebra quoter
 * does not take a fee parameter). Return DEX default with source='default'.
 *
 * V2/other pools: use DEX default (fee is not pool-specific).
 *
 * On RPC failure for V3: fallback to default with 'default_fallback' source.
 */
export async function resolvePoolFeeBps(
  client: PublicClient | null,
  poolAddress: string,
  monitorModel: string,
  dexType: string,
  defaultFeeBps: number,
): Promise<ResolvedFee> {
  // Non-V3 monitor model: fee is not pool-specific
  if (monitorModel !== 'v3') {
    return { feeBps: defaultFeeBps, feeSource: 'default' };
  }

  // Camelot/Algebra: dynamic fees, no fee() function, quoter handles internally
  if (dexType === 'camelot') {
    return { feeBps: defaultFeeBps, feeSource: 'default' };
  }

  if (!client) {
    return { feeBps: defaultFeeBps, feeSource: 'default_fallback' };
  }

  try {
    const feeRaw = await client.readContract({
      address: poolAddress as Address,
      abi: V3_POOL_FEE_ABI,
      functionName: 'fee',
    });
    // On-chain fee() returns uint24 in hundredths of a bps (e.g. 500 = 5 bps)
    const feeBps = Number(feeRaw) / 100;
    return { feeBps, feeSource: 'on_chain' };
  } catch {
    return { feeBps: defaultFeeBps, feeSource: 'default_fallback' };
  }
}
```

- [ ] **Step 4: Run build and tests**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm run build --workspace=scanner && node --test dist/runtime/scanner-setup.test.js`
Expected: 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add scanner/src/runtime/scanner-setup.ts scanner/src/runtime/scanner-setup.test.ts
git commit -m "feat(a6.1): add resolvePoolFeeBps utility with on-chain V3 fee resolution

Queries pool.fee() for V3-family pools at startup. Skips Camelot/Algebra
(dynamic fees, quoter handles internally). Falls back to DEX default on
RPC failure. Unit tests cover all five branches: v3 on-chain, v2 default,
camelot skip, RPC error fallback, null client fallback."
```

---

## Task 2: Make `seedPools` async and use resolved fees

**Files:**
- Modify: `scanner/src/runtime/scanner-setup.ts:28-47`
- Modify: `scanner/src/index.ts:67`
- Modify: `scanner/src/runtime/scanner-setup.test.ts` (add integration test)

The single canonical signature for `seedPools` is:

```typescript
async function seedPools(monitor: PoolMonitor, chainConfig: ChainConfig, logger: Logger): Promise<void>
```

`PoolMonitor` does not expose its client. Instead, `seedPools` creates a temporary `PublicClient` using `chainConfig.httpRpc` for the startup fee queries. The fire-and-forget `void monitor.addPool(pool)` pattern is preserved.

- [ ] **Step 1: Write the contract test for fee passthrough**

Add to `scanner/src/runtime/scanner-setup.test.ts`:

```typescript
describe("resolvePoolFeeBps fee passthrough contract", () => {
  it("resolved fee differs from default when on-chain fee differs", async () => {
    // This validates the contract that seedPools relies on:
    // resolvePoolFeeBps returns the on-chain fee, NOT the DEX default,
    // so when seedPools passes resolved.feeBps to monitor.addPool,
    // the monitor receives the true fee.
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");

    const mockClient = {
      readContract: mock.fn(async () => 500n) // 5 bps pool
    };
    const resolved = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "v3",
      30 // default would be 30
    );

    // The resolved fee must differ from the default
    assert.equal(resolved.feeBps, 5, "must return on-chain fee (5 bps), not default (30)");
    assert.notEqual(resolved.feeBps, 30, "fee must NOT be the DEX default");
    assert.equal(resolved.feeSource, "on_chain");
  });
});
```

Note: True end-to-end `seedPools` integration testing would require mocking
`createPublicClient`, `getActivePairs`, and `monitor.addPool` — this is
deferred because `resolvePoolFeeBps` is the critical contract boundary.
Manual verification via `pool_fee_audit` logs (Task 5) provides the E2E proof.

- [ ] **Step 2: Convert `seedPools` to async with fee resolution**

Replace the current `seedPools` function in `scanner/src/runtime/scanner-setup.ts` (lines 28-47) with:

```typescript
export async function seedPools(
  monitor: PoolMonitor,
  chainConfig: ChainConfig,
  logger: Logger,
): Promise<void> {
  const chain = chainConfig.name;
  const pairs = getActivePairs(chain);

  // Create a temporary client for startup fee queries only
  const client = createPublicClient({
    transport: http(chainConfig.httpRpc),
  });

  // Resolve all V3 pool fees in parallel
  const feeQueries: Promise<{ pool: MonitoredPool; resolved: ResolvedFee }>[] = [];

  for (const pair of pairs) {
    const dexA = getDexConfigByName(pair.dexA);
    const dexB = getDexConfigByName(pair.dexB);

    feeQueries.push(
      resolvePoolFeeBps(client, pair.poolAAddr, dexA.monitorModel, dexA.type, dexA.defaultFeeBps)
        .then(resolved => ({
          pool: {
            poolAddress: pair.poolAAddr,
            dex: dexA,
            token0: pair.tokenIn,
            token1: pair.tokenOut,
            feeBps: resolved.feeBps,
          },
          resolved,
        }))
    );
    feeQueries.push(
      resolvePoolFeeBps(client, pair.poolBAddr, dexB.monitorModel, dexB.type, dexB.defaultFeeBps)
        .then(resolved => ({
          pool: {
            poolAddress: pair.poolBAddr,
            dex: dexB,
            token0: pair.tokenIn,
            token1: pair.tokenOut,
            feeBps: resolved.feeBps,
          },
          resolved,
        }))
    );
  }

  const results = await Promise.all(feeQueries);

  for (const { pool, resolved } of results) {
    logger.info({
      event: 'pool_fee_audit',
      poolAddress: pool.poolAddress,
      dexName: pool.dex.name,
      dexType: pool.dex.type,
      monitorModel: pool.dex.monitorModel,
      defaultFeeBps: pool.dex.defaultFeeBps,
      loadedFeeBps: pool.feeBps,
      feeSource: resolved.feeSource,
      chain,
    }, `pool fee resolved: ${pool.feeBps} bps (${resolved.feeSource})`);

    void monitor.addPool(pool);
  }
}
```

- [ ] **Step 3: Update `index.ts` to use new `seedPools` signature**

In `scanner/src/index.ts`, change line 67 from:

```typescript
seedPools(monitor, chain.name);
```

to:

```typescript
await seedPools(monitor, chain, logger);
```

Note: `chain` in `index.ts` is already a `ChainConfig` (line 37: `const chain = getChainConfig(args.chain)`), so this passes correctly.

- [ ] **Step 4: Verify `ChainConfig` has `httpRpc`**

Run: `grep -n 'httpRpc' shared/src/types.ts` to confirm `ChainConfig` has this field. If it's named differently (e.g., `rpcUrl`), adjust the `createPublicClient` call accordingly.

- [ ] **Step 5: Run build**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm run build --workspace=scanner`
Expected: Clean build, no errors.

- [ ] **Step 6: Run all tests to verify no regression**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm test --workspace=scanner`
Expected: All tests pass (existing + new).

- [ ] **Step 7: Commit**

```bash
git add scanner/src/runtime/scanner-setup.ts scanner/src/runtime/scanner-setup.test.ts scanner/src/index.ts
git commit -m "feat(a6.1): make seedPools async with on-chain V3 fee resolution

seedPools(monitor, chainConfig, logger) now queries pool.fee() for
V3-family pools at startup via Promise.all (parallelized). Creates a
temporary PublicClient from chainConfig.httpRpc for fee queries.
Emits pool_fee_audit log per pool with loadedFeeBps and feeSource.
Fire-and-forget addPool pattern preserved. Camelot pools skipped
(dynamic fees, quoter handles internally)."
```

---

## Task 3: Add fee-tier telemetry to route-finder rejection logs

**Files:**
- Modify: `scanner/src/core/route-finder.ts:11-21` (RouteScanStats)
- Modify: `scanner/src/core/route-finder.ts:28-41` (RejectedDirectCandidate)
- Modify: `scanner/src/core/route-finder.ts:269-295` (createRejectedDirectCandidate)
- Modify: `scanner/src/core/route-finder.ts:297-318` (logDirectRejection)
- Modify: `scanner/src/core/route-finder.ts:78-91` (findRoutes stats return)
- Modify: `scanner/src/index.ts:138-160` (route_scan_summary log)

- [ ] **Step 1: Add `entryPoolFeeBps` and `exitPoolFeeBps` to `RejectedDirectCandidate`**

In `scanner/src/core/route-finder.ts`, add two fields to the `RejectedDirectCandidate` interface (after line 38, before `rejectionReason`):

```typescript
entryPoolFeeBps: number;
exitPoolFeeBps: number;
```

- [ ] **Step 2: Update `createRejectedDirectCandidate` to include fee fields**

In the `createRejectedDirectCandidate` function (lines 280-294), add to the return object (after `exitDex`):

```typescript
entryPoolFeeBps: input.entryPool.feeBps,
exitPoolFeeBps: input.exitPool.feeBps,
```

- [ ] **Step 3: Surface fee fields in `logDirectRejection`**

In the `logDirectRejection` function (lines 302-317), add to the log object (after `exitDex`):

```typescript
entryPoolFeeBps: rejection.entryPoolFeeBps,
exitPoolFeeBps: rejection.exitPoolFeeBps,
```

- [ ] **Step 4: Add `feeVariantPoolsMonitored` to `RouteScanStats`**

Add to the `RouteScanStats` interface (after line 20):

```typescript
feeVariantPoolsMonitored: number;
```

In the `findRoutes` function, compute this after `const pools = registry.getAllPools(chain);` (line 56). Import `getDexConfigByName` is already imported (line 4). Derive defaults from DEX configs rather than hardcoding:

```typescript
// Count V3 pools with fee tiers that differ from their DEX default
const feeVariantPoolsMonitored = pools.filter(p => {
  if (p.dexType !== 'v3') return false;
  try {
    const dex = getDexConfigByName(p.dex);
    return p.feeBps !== dex.defaultFeeBps;
  } catch {
    return false;
  }
}).length;
```

Add `feeVariantPoolsMonitored` to the stats object in the return block (around line 88):

```typescript
feeVariantPoolsMonitored,
```

- [ ] **Step 5: Surface `feeVariantPoolsMonitored` in `index.ts` log**

In `scanner/src/index.ts`, add to the `route_scan_summary` log object (after `totalRoutes` around line 157):

```typescript
feeVariantPoolsMonitored: stats.feeVariantPoolsMonitored,
```

- [ ] **Step 6: Run build and tests**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm run build --workspace=scanner && npm test --workspace=scanner`
Expected: Clean build, all tests pass.

- [ ] **Step 7: Commit**

```bash
git add scanner/src/core/route-finder.ts scanner/src/index.ts
git commit -m "feat(a6.1): add fee-tier telemetry to route rejection and scan summary

Adds entryPoolFeeBps/exitPoolFeeBps to RejectedDirectCandidate and
pre_ladder_direct_rejected log events. Adds feeVariantPoolsMonitored
count to RouteScanStats and route_scan_summary (derived from DEX
defaults, not hardcoded). Enables fee-tier attribution in A6.1."
```

---

## Task 4: Build verification and full test run

**Files:**
- No new files

- [ ] **Step 1: Full workspace build**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm run build`
Expected: Clean build across all workspaces.

- [ ] **Step 2: Full test suite**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm test --workspace=scanner`
Expected: All tests pass (existing + new).

- [ ] **Step 3: TypeScript strict check**

Run: `cd /Users/messhirbush/Projects/web3/neroflash && npm run typecheck --workspace=scanner`
Expected: No type errors.

- [ ] **Step 4: Verify fee resolution logic with a dry run**

Run via `npx tsx` (ESM-compatible):

```bash
cd /Users/messhirbush/Projects/web3/neroflash && npx tsx -e "
import { createPublicClient, http } from 'viem';
const client = createPublicClient({ transport: http(process.env.BASE_HTTP_RPC || 'https://base-mainnet.g.alchemy.com/v2/' + process.env.ALCHEMY_API_KEY) });
const ABI = [{ inputs: [], name: 'fee', outputs: [{ name: '', type: 'uint24' }], stateMutability: 'view', type: 'function' }] as const;
const FACTORY_ABI = [{ inputs: [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }], name: 'getPool', outputs: [{ type: 'address' }], stateMutability: 'view', type: 'function' }] as const;
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const FACTORY = '0x33128a8fC17869897dcE68Ed026d694621f6FDfD';
for (const tier of [100, 500, 3000, 10000]) {
  const addr = await client.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getPool', args: [WETH, USDC, tier] });
  if (addr !== '0x0000000000000000000000000000000000000000') {
    const fee = await client.readContract({ address: addr, abi: ABI, functionName: 'fee' });
    console.log('tier:', tier, 'pool:', addr, 'fee():', Number(fee), '=', Number(fee)/100, 'bps');
  } else {
    console.log('tier:', tier, 'pool: NONE');
  }
}
"
```

Expected: At least one non-3000 tier pool exists and `fee()` returns the correct value.

---

## Task 5: Deploy to VPS and collect A6.1.c evidence

**Files:**
- No code changes — deploy and observe

- [ ] **Step 1: Push to main**

```bash
git push origin main
```

- [ ] **Step 2: Deploy to VPS**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 'cd /home/ubuntu && git pull origin main && npm run build && pm2 restart all'
```

- [ ] **Step 3: Verify `pool_fee_audit` logs show on-chain fee resolution**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 'grep pool_fee_audit /home/ubuntu/logs/scanner-base-out.log | tail -20'
```

Expected: Log lines with `feeSource: "on_chain"` for V3 pools (except Camelot which shows `feeSource: "default"`). At least some `loadedFeeBps` values should differ from 30 if non-default pools exist in the seeded universe.

- [ ] **Step 4: Verify `route_scan_summary` includes `feeVariantPoolsMonitored`**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 'grep route_scan_summary /home/ubuntu/logs/scanner-base-out.log | tail -5'
```

Expected: `feeVariantPoolsMonitored` field present. Value depends on whether seeded pools include non-default fee tiers.

- [ ] **Step 5: Verify `pre_ladder_direct_rejected` includes fee fields**

```bash
ssh -i ~/.ssh/neroflash.pem ubuntu@3.218.152.64 'grep pre_ladder_direct_rejected /home/ubuntu/logs/scanner-base-out.log | tail -5'
```

Expected: `entryPoolFeeBps` and `exitPoolFeeBps` fields present in every rejection log.

- [ ] **Step 6: Collect 30+ minutes of data and classify**

After 30 minutes, capture:
- `pool_fee_audit` excerpt showing fee resolution
- `route_scan_summary` showing `feeVariantPoolsMonitored` and `directProfitable`
- Any `size_ladder_band` events
- Any `simulation_result` events
- Commit SHA

Classify as one of:
- `MINIMAL_SCOPE_UNLOCKED_TO_LADDER`
- `MINIMAL_SCOPE_REACHED_NATIVE_BUT_NOT_SIM_PASS`
- `STILL_NO_EDGE_AT_MINIMAL_SCOPE`
- `FEE_STRUCTURE_PRIMARY`
- `MULTI_FACTOR` (only if external market/VPS condition change coincides, making fee-tier isolation impossible)

- [ ] **Step 7: Write evidence artifact**

Create `docs/kb/trade-execution/evidence/2026-03-24-a6-1-fee-truth-restoration.md` with:
- Commit SHA
- A6.1.a baseline audit (pre-change corruption evidence from Task 0)
- `pool_fee_audit` log excerpts (post-change)
- `route_scan_summary` log excerpts
- `pre_ladder_direct_rejected` log excerpts with fee fields
- Classification and reasoning
- Link to spec

- [ ] **Step 8: Commit evidence**

```bash
git add docs/kb/trade-execution/evidence/2026-03-24-a6-1-fee-truth-restoration.md
git commit -m "docs(a6.1): fee-tier truth restoration evidence artifact

Classification: [RESULT]
See linked spec and evidence for full telemetry."
```

---

## Implementation Notes

### What the `fee()` function returns
- V3 pool `fee()` returns `uint24` — the fee in hundredths of a basis point
- Example: 500 = 0.05% = 5 bps; 3000 = 0.30% = 30 bps; 10000 = 1.00% = 100 bps
- Conversion: `feeBps = feeRaw / 100`

### What downstream expects
- `PoolState.feeBps` is in basis points (e.g., 5, 30, 100)
- `SwapStep.fee` = `pool.feeBps * 100` (route-finder.ts:444) — so for 5 bps pool, fee = 500
- V3 quoter expects fee as uint24 (500 for 5 bps pool) — this is what SwapStep.fee provides
- So the full chain is: on-chain `fee()` returns 500 → `feeBps = 5` → step `fee = 5 * 100 = 500` → quoter receives 500

### Aerodrome Slipstream note
- Slipstream pools use `tickSpacing` instead of `fee` for pool identification
- However, the Slipstream quoter still accepts a `fee` parameter
- The `fee()` function on Slipstream pools returns the actual fee tier
- So the same `resolvePoolFeeBps` logic works for Slipstream (monitorModel='v3', type='slipstream')

### Camelot/Algebra note
- Algebra quoter does NOT take a `fee` parameter (confirmed in native-quoter.ts:141-149)
- Camelot in dexes.ts: `monitorModel: 'v3'`, `type: 'camelot'`
- `resolvePoolFeeBps` checks `dexType === 'camelot'` and returns `feeSource: 'default'` — no RPC call
- This produces clean audit logs (`default` vs `default_fallback`) distinguishing intentional skip from RPC failure

### `feeVariantPoolsMonitored` accuracy
- This metric is computed on each scan cycle from the pool registry
- On the first scan after startup, pools may not yet have event-sourced state, but `feeBps` is set at seed time (before events)
- The metric compares each pool's `feeBps` against its DEX's `defaultFeeBps`, derived from DEX config (not hardcoded)
- The metric will be 0 if no non-default fee pools exist in the seeded universe — which is informative (means seeding doesn't include non-default-fee pools yet)

### `ChainConfig.httpRpc` field check
- Verify before Step 4 of Task 2 that `ChainConfig` includes an HTTP RPC URL field
- If it's named differently (e.g., `rpcHttp`, `httpUrl`), adjust the `createPublicClient` transport accordingly
- The field is needed only at startup for fee queries — the pool monitor uses its own connection
