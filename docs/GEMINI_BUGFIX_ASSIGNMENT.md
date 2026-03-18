# Gemini Bugfix Assignment — Agent Fixes

> You are a Gemini instance working on NeroFlash. Branch: `fix/agent-bugs`. Workspace: `agent/`.
> This file tells you exactly what to fix, in what order, and when to stop.

---

## Before You Start

1. Create your branch from `fix/bugfix-phase3` (NOT main):
   ```bash
   git fetch origin
   git checkout fix/bugfix-phase3
   git checkout -b fix/agent-bugs
   ```
2. Read `shared/src/db.ts` — the row mapper has been added. All `SELECT *` queries via shared getter functions now return properly camelCase-mapped objects. You do NOT need to handle snake_case conversion for shared getters.
3. Read `agent/src/index.ts` — the entry point you'll modify.
4. Read `agent/src/discovery/pool-factory-monitor.ts` — factory monitor you'll enhance.
5. Read `agent/src/decisions/pair-lifecycle.ts` — lifecycle logic you'll guard.

---

## Tasks (5 issues, do in this order)

### FIX-6: runHealthMonitor Async Not Awaited

**File:** `agent/src/index.ts:69-75`
**Bug:** `runHealthMonitor()` returns a `Promise` but is called inside a synchronous `try/catch` in a `setInterval`. The `try/catch` will NOT catch Promise rejections — they become unhandled rejections that crash the process.

**Fix:** Change the setInterval callback to properly handle the async function:
```typescript
// Health Monitor: 60s interval (scanner heartbeat checks, graduation alerts)
setInterval(() => {
  runHealthMonitor().catch((err) => {
    console.error('Error in Health Monitor:', err);
  });
}, 60 * 1000);
```

Remove the surrounding `try/catch` — it's misleading and does nothing for async errors.

### FIX-7: Daily Summary Fires Every Hour During 8am UTC

**File:** `agent/src/index.ts:79-86`
**Bug:** `now.getUTCMinutes() < 60` is always true (minutes are 0-59). So `sendDailySummary()` fires on every hourly check during the 8am hour. Since the interval is 1 hour, it should only fire once, but the guard is still wrong and could fire multiple times if the interval drifts.

**Fix:** Use a DB-backed dedup flag:
```typescript
// Daily Summary: check every hour, send once per day at 8am UTC
setInterval(() => {
  const now = new Date();
  if (now.getUTCHours() === 8) {
    const today = now.toISOString().slice(0, 10); // YYYY-MM-DD
    const lastSent = getSystemState('daily_summary_last_sent');
    if (lastSent !== today) {
      setSystemState('daily_summary_last_sent', today);
      sendDailySummary();
    }
  }
}, 60 * 60 * 1000);
```

Add imports for `getSystemState` and `setSystemState` from `neroflash-shared` (they may already be imported — check first).

### FIX-9: pool-factory-monitor.ts — onLogs Unhandled Rejections

**File:** `agent/src/discovery/pool-factory-monitor.ts:32-53`
**Bug:** The `onLogs` callbacks are `async` but errors are not caught. If `processNewPool` throws (e.g., DB error, network issue), it becomes an unhandled rejection.

**Fix:** Wrap the loop body in each `onLogs` callback with try/catch:

For V2 (line ~32):
```typescript
onLogs: async logs => {
  for (const log of logs) {
    try {
      const args = log.args as { token0?: string; token1?: string; pair?: string };
      const { token0, token1, pair } = args;
      if (!token0 || !token1 || !pair) continue;
      await processNewPool('base', 'v2', token0, token1, pair);
    } catch (err) {
      console.error('[FactoryMonitor] Error processing V2 log:', err);
    }
  }
}
```

Same pattern for V3 (line ~43).

### FIX-11: Factory Monitor Only Watches Base

**File:** `agent/src/discovery/pool-factory-monitor.ts:6-11`
**Bug:** `FACTORIES` only has Base entries. Arbitrum and ZKsync pools are never discovered automatically.

**Fix:**
1. Expand the FACTORIES config:
```typescript
const FACTORIES: Record<string, { v2?: string; v3?: string }> = {
  base: {
    v2: '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6', // Aerodrome V2
    v3: '0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A'  // Aerodrome Slipstream
  },
  arbitrum: {
    v3: '0x1F98431c8aD98523631AE4a59f267346ea31F984'  // Uniswap V3
  },
  zksync: {
    v2: '0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb'  // SyncSwap
  }
};
```

2. Add chain-to-viem-chain mapping:
```typescript
import { base, arbitrum, zksync } from 'viem/chains';

const CHAIN_MAP = { base, arbitrum, zksync } as const;
const WS_RPC_KEYS: Record<string, string> = {
  base: 'BASE_WS_RPC',
  arbitrum: 'ARB_WS_RPC',
  zksync: 'ZKSYNC_WS_RPC'
};
```

3. Refactor `startFactoryMonitors` to loop over all chains:
```typescript
export async function startFactoryMonitors() {
  for (const [chainName, factories] of Object.entries(FACTORIES)) {
    const envKey = WS_RPC_KEYS[chainName];
    const wsRpc = envKey ? process.env[envKey] : undefined;
    if (!wsRpc) {
      console.warn(`${envKey} not set. Factory monitor disabled for ${chainName}.`);
      continue;
    }

    const viemChain = CHAIN_MAP[chainName as keyof typeof CHAIN_MAP];
    const client = createPublicClient({
      chain: viemChain,
      transport: webSocket(wsRpc),
    });

    if (factories.v2) {
      client.watchEvent({
        address: factories.v2 as `0x${string}`,
        event: PAIR_CREATED_EVENT,
        onLogs: async logs => {
          for (const log of logs) {
            try {
              const args = log.args as { token0?: string; token1?: string; pair?: string };
              const { token0, token1, pair } = args;
              if (!token0 || !token1 || !pair) continue;
              await processNewPool(chainName, 'v2', token0, token1, pair);
            } catch (err) {
              console.error(`[FactoryMonitor] Error processing ${chainName} V2 log:`, err);
            }
          }
        }
      });
    }

    if (factories.v3) {
      client.watchEvent({
        address: factories.v3 as `0x${string}`,
        event: POOL_CREATED_EVENT,
        onLogs: async logs => {
          for (const log of logs) {
            try {
              const args = log.args as { token0?: string; token1?: string; pool?: string };
              const { token0, token1, pool } = args;
              if (!token0 || !token1 || !pool) continue;
              await processNewPool(chainName, 'v3', token0, token1, pool);
            } catch (err) {
              console.error(`[FactoryMonitor] Error processing ${chainName} V3 log:`, err);
            }
          }
        }
      });
    }

    console.log(`Factory monitor started for ${chainName}`);
  }
}
```

4. Update `processNewPool` to use generic DEX names:
```typescript
async function processNewPool(chain: string, dexType: 'v2'|'v3', token0: string, token1: string, poolAddr: string) {
  const filterResult = await filterPool(chain, poolAddr, dexType, token0, token1);
  if (!filterResult.passed) return;

  const dexName = chain === 'base' ? `aerodrome-${dexType}` :
                  chain === 'arbitrum' ? (dexType === 'v3' ? 'uniswap-v3' : 'camelot') :
                  chain === 'zksync' ? 'syncswap' : `unknown-${dexType}`;

  insertPair({
    chain,
    dexA: dexName,
    dexB: 'unknown',
    tokenIn: token0,
    tokenOut: token1,
    poolAAddr: poolAddr,
    poolBAddr: '',
    status: 'discovered',
    tvlUsd: filterResult.tvlUsd,
    createdAt: Math.floor(Date.now() / 1000)
  });
  console.log(`[FactoryMonitor] Added new discovered pair on ${chain}: ${token0}/${token1} at ${poolAddr}`);
}
```

### FIX-14: discovered→paper Transition Has No Guard

**File:** `agent/src/decisions/pair-lifecycle.ts:78-81`
**Bug:** Every discovered pair is immediately promoted to paper with no validation. This bypasses the TVL/liquidity filter that pool-factory-monitor applies during discovery.

**Fix:** Add a minimum TVL guard before promoting:
```typescript
} else if (pair.status === 'discovered') {
  // Only promote to paper if the pair has minimum TVL
  if (pair.tvlUsd >= 50_000) {
    newStatus = 'paper';
    reasoning = `Moved from DISCOVERED to PAPER for testing (TVL: $${pair.tvlUsd.toFixed(0)})`;
  }
}
```

Import `MIN_TVL_USD` from `neroflash-shared` if available, otherwise use `50_000` inline (matches the env default in constants.ts).

Note: `pair.tvlUsd` will work correctly because the row mapper in db.ts now converts `tvl_usd` to `tvlUsd`.

---

## When Done

1. Commit all changes on `fix/agent-bugs` with message:
   ```
   fix(agent): resolve 5 bugs — async handling, daily summary dedup, factory try/catch, multi-chain factories, discovered guard
   ```
2. **STOP. Do NOT merge to main or fix/bugfix-phase3. The orchestrator (Opus) handles merges.**

## Boundaries

- Only modify files in `agent/src/`
- Do NOT modify `shared/`, `scanner/`, `contracts/`, or `infra/`
- Import from `neroflash-shared` — the shared package is linked
- Strict TypeScript — no `any` types (except existing `any` casts in telegram-bot.ts for Telegraf message parsing which are acceptable)
- All error handling must log context (chain name, error message)
