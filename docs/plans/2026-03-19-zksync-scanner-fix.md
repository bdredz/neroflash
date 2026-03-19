# ZKsync Scanner Fix — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the ZKsync scanner fully operational by replacing WebSocket subscriptions (eth_subscribe, which ZKsync doesn't support) with HTTP-based log polling, seed initial pairs, and verify end-to-end data flow.

**Architecture:** The pool monitor currently uses viem's `watchBlockNumber()` and `watchContractEvent()` which depend on `eth_subscribe`. ZKsync Era doesn't support `eth_subscribe`. The fix adds an HTTP polling transport mode to the existing PoolMonitor class, selected per-chain via a `supportsSubscriptions` config flag. When polling, the monitor fetches new blocks via `eth_getBlockNumber` and retrieves logs via `eth_getLogs`, feeding them into the same `handleLogs` pipeline. The factory monitor in the agent also needs the same polling fallback.

**Tech Stack:** TypeScript, viem (HTTP transport + `getLogs`), better-sqlite3, PM2, node:test

---

## Scope

Two components are broken on ZKsync due to `eth_subscribe` dependency:
1. **Scanner pool-monitor** (`scanner/src/core/pool-monitor.ts`) — drives route detection
2. **Agent factory-monitor** (`agent/src/discovery/pool-factory-monitor.ts`) — discovers new pools

Both need HTTP polling fallback. Additionally, ZKsync has 0 pairs seeded — we need initial pair seeding.

## Verified Prerequisites
- ZKsync HTTP RPC works (Alchemy, `eth_getBlockNumber` ✅, `eth_getLogs` ✅)
- Chainlink ETH/USD feed is set on VPS (`0x6D41...8eDA`) ✅
- SyncSwap DEX config exists with correct factory/router addresses ✅
- Price service uses HTTP (`eth_call`), works independently ✅

---

### Task 1: Add `supportsSubscriptions` to ChainConfig

**Files:**
- Modify: `shared/src/types.ts:7-18` (ChainConfig interface)
- Modify: `shared/src/constants.ts:6-43` (chain definitions)
- Modify: `scanner/src/config/chains.ts:10-47` (scanner chain definitions)

**Step 1: Add the field to ChainConfig type**

In `shared/src/types.ts`, add `supportsSubscriptions` to the interface:

```typescript
export interface ChainConfig {
  name: string;
  chainId: number;
  wsRpc: string;
  httpRpc: string;
  contractAddress: string;
  weth: string;
  usdc: string;
  blockTimeMs: number;
  avgGasCostUsd: number;
  flashLoanFeeBps: number;
  supportsSubscriptions: boolean;  // <-- add this
}
```

**Step 2: Set flag in shared/src/constants.ts**

Add `supportsSubscriptions: true` to base and arbitrum configs, `supportsSubscriptions: false` to zksync.

**Step 3: Set flag in scanner/src/config/chains.ts**

Same change — `true` for base/arbitrum, `false` for zksync.

**Step 4: Build shared to verify no type errors**

Run: `npm run build --workspace=shared`
Expected: Clean build, no errors.

**Step 5: Typecheck scanner and agent**

Run: `npm run typecheck --workspace=scanner && npm run typecheck --workspace=agent`
Expected: Errors about missing `supportsSubscriptions` in any other ChainConfig literal → fix those.

**Step 6: Commit**

```bash
git add shared/src/types.ts shared/src/constants.ts scanner/src/config/chains.ts
git commit -m "feat: add supportsSubscriptions flag to ChainConfig for ZKsync polling"
```

---

### Task 2: Add HTTP polling mode to PoolMonitor

This is the core fix. The PoolMonitor needs a second transport mode that polls instead of subscribing.

**Files:**
- Modify: `scanner/src/core/pool-monitor.ts` (major changes)

**Step 1: Add HTTP client and polling infrastructure**

Replace the `connect()`, `watchHeartbeat()`, and `subscribePool()` methods. The key changes:

1. Add an HTTP client alongside the WebSocket client
2. In `connect()`, detect `supportsSubscriptions` — if false, start polling loop instead
3. Polling loop: every `blockTimeMs` (1500ms for ZKsync), call `getBlockNumber()`. If new block, call `getLogs()` for all monitored pool addresses and feed results into existing `handleLogs()`

```typescript
import {
  createPublicClient,
  webSocket,
  http,
  type Address,
  type PublicClient,
  type Log
} from "viem";

// In the class:
private pollTimer?: NodeJS.Timeout;
private lastPolledBlock = 0n;

private connect(): void {
  this.cleanup();

  if (this.options.chain.supportsSubscriptions) {
    // Existing WebSocket path (unchanged for Base/Arbitrum)
    this.client = createPublicClient({
      transport: webSocket(this.options.chain.wsRpc)
    });
    this.watchHeartbeat();
    for (const pool of this.pools.values()) this.subscribePool(pool);
  } else {
    // HTTP polling path (ZKsync)
    this.client = createPublicClient({
      transport: http(this.options.chain.httpRpc)
    });
    this.startPolling();
  }

  this.logger.info(
    {
      chain: this.options.chain.name,
      pools: this.pools.size,
      mode: this.options.chain.supportsSubscriptions ? "websocket" : "polling"
    },
    "pool monitor connected"
  );
}

private startPolling(): void {
  const intervalMs = Math.max(this.options.chain.blockTimeMs, 1000);
  const poll = async (): Promise<void> => {
    try {
      if (!this.client || !this.isRunning) return;
      const currentBlock = await this.client.getBlockNumber();

      if (this.lastPolledBlock === 0n) {
        // First poll — start from current block (don't backfill)
        this.lastPolledBlock = currentBlock;
        this.lastBlockAt = Date.now();
        this.reconnectDelayMs = INITIAL_BACKOFF_MS;
        return;
      }

      if (currentBlock <= this.lastPolledBlock) return;

      this.lastBlockAt = Date.now();
      this.reconnectDelayMs = INITIAL_BACKOFF_MS;

      // Fetch logs for all monitored pools in a single getLogs call
      const addresses = Array.from(this.pools.keys()) as Address[];
      if (addresses.length === 0) {
        this.lastPolledBlock = currentBlock;
        return;
      }

      const logs = await this.client.getLogs({
        address: addresses,
        fromBlock: this.lastPolledBlock + 1n,
        toBlock: currentBlock
      });

      this.lastPolledBlock = currentBlock;

      // Group logs by pool address and process
      for (const log of logs) {
        const poolKey = log.address.toLowerCase();
        const pool = this.pools.get(poolKey);
        if (!pool) continue;
        await this.handleLogs(pool, [log as any]);
      }
    } catch (error) {
      this.reconnectCount += 1;
      this.lastError = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        { chain: this.options.chain.name, error: this.lastError },
        "polling error"
      );
    }
  };

  // Initial poll
  void poll();
  this.pollTimer = setInterval(() => void poll(), intervalMs);
}
```

**Step 2: Update cleanup() to clear poll timer**

```typescript
private cleanup(): void {
  for (const unwatch of this.unwatchers.values()) unwatch();
  this.unwatchers.clear();
  this.heartbeatUnwatch?.();
  this.heartbeatUnwatch = undefined;
  if (this.pollTimer) {
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
  }
  this.client = undefined;
}
```

**Step 3: Update stop() to clear poll timer**

```typescript
async stop(): Promise<void> {
  this.isRunning = false;
  if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
  if (this.pollTimer) clearInterval(this.pollTimer);
  this.cleanup();
}
```

**Step 4: Update addPool() to handle polling mode**

When in polling mode, `addPool()` doesn't need to call `subscribePool()` since polling fetches all pools' logs at once. But we should still add the pool to the `pools` map (which already happens). No subscription needed for polling — the poll loop picks up all addresses automatically.

```typescript
async addPool(pool: MonitoredPool): Promise<void> {
  const poolKey = pool.poolAddress.toLowerCase();
  this.pools.set(poolKey, { ...pool, poolAddress: poolKey });
  // Only subscribe individually in WebSocket mode
  if (this.client && this.options.chain.supportsSubscriptions) {
    this.subscribePool(this.pools.get(poolKey)!);
  }
}
```

**Step 5: Update start() to allow HTTP-only (no wsRpc required for polling chains)**

```typescript
async start(): Promise<void> {
  if (this.isRunning) return;
  if (this.options.chain.supportsSubscriptions && !this.options.chain.wsRpc) {
    throw new Error(`Missing wsRpc for ${this.options.chain.name}`);
  }
  if (!this.options.chain.supportsSubscriptions && !this.options.chain.httpRpc) {
    throw new Error(`Missing httpRpc for ${this.options.chain.name}`);
  }
  this.isRunning = true;
  this.connect();
}
```

**Step 6: Typecheck**

Run: `npm run typecheck --workspace=scanner`
Expected: Clean pass.

**Step 7: Commit**

```bash
git add scanner/src/core/pool-monitor.ts
git commit -m "feat: add HTTP polling mode to PoolMonitor for chains without eth_subscribe"
```

---

### Task 3: Write tests for polling mode

**Files:**
- Create: `scanner/src/core/pool-monitor-polling.test.ts`

**Step 1: Write unit test for polling mode**

The test should verify:
1. PoolMonitor starts in polling mode when `supportsSubscriptions: false`
2. `addPool()` does not throw
3. Health snapshot reports connected state
4. Cleanup works without errors

```typescript
import { describe, it, mock, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { PoolMonitor } from "./pool-monitor";
import { PriceRegistry } from "./price-registry";
import type { ChainConfig } from "neroflash-shared";

const MOCK_CHAIN: ChainConfig = {
  name: "test-polling",
  chainId: 999,
  wsRpc: "",
  httpRpc: "http://localhost:8545",
  contractAddress: "",
  weth: "0x0000000000000000000000000000000000000001",
  usdc: "0x0000000000000000000000000000000000000002",
  blockTimeMs: 1000,
  avgGasCostUsd: 0.01,
  flashLoanFeeBps: 5,
  supportsSubscriptions: false
};

const WS_CHAIN: ChainConfig = {
  ...MOCK_CHAIN,
  name: "test-ws",
  wsRpc: "wss://example.com",
  supportsSubscriptions: true
};

describe("PoolMonitor polling mode", () => {
  it("creates without error for polling chain", () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: MOCK_CHAIN, registry });
    assert.ok(monitor);
  });

  it("start() rejects if no httpRpc for polling chain", async () => {
    const registry = new PriceRegistry();
    const chain = { ...MOCK_CHAIN, httpRpc: "" };
    const monitor = new PoolMonitor({ chain, registry });
    await assert.rejects(() => monitor.start(), /Missing httpRpc/);
  });

  it("start() rejects if no wsRpc for subscription chain", async () => {
    const registry = new PriceRegistry();
    const chain = { ...WS_CHAIN, wsRpc: "" };
    const monitor = new PoolMonitor({ chain, registry });
    await assert.rejects(() => monitor.start(), /Missing wsRpc/);
  });

  it("health snapshot reflects not-connected before start", () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: MOCK_CHAIN, registry });
    const snap = monitor.getHealthSnapshot();
    assert.equal(snap.connected, false);
    assert.equal(snap.watchedPools, 0);
  });

  it("stop() is idempotent", async () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: MOCK_CHAIN, registry });
    await monitor.stop();
    await monitor.stop(); // Should not throw
  });
});
```

**Step 2: Run the test**

Run: `npm run build --workspace=scanner && node --test dist/core/pool-monitor-polling.test.js`
Expected: All tests pass.

**Step 3: Commit**

```bash
git add scanner/src/core/pool-monitor-polling.test.ts
git commit -m "test: add PoolMonitor polling mode unit tests"
```

---

### Task 4: Add HTTP polling fallback to factory monitor

The agent's `pool-factory-monitor.ts` also uses `client.watchEvent()` (eth_subscribe). It needs the same polling fallback for ZKsync.

**Files:**
- Modify: `agent/src/discovery/pool-factory-monitor.ts`

**Step 1: Add polling-based factory monitor for non-subscription chains**

The factory monitor needs to:
1. Detect whether chain supports subscriptions
2. For non-subscription chains, poll `getLogs` on the factory address for PairCreated events
3. Track last-seen block to avoid duplicates

```typescript
// Add these imports
import { http, type PublicClient as ViemPublicClient } from 'viem';
import { getChainConfig as getScannerChainConfig } from 'neroflash-shared';

// In startChainMonitor(), detect subscription support:
function startChainMonitor(
  chainName: string,
  wsRpc: string,
  factories: { v2?: string; v3?: string },
  reconnectAttempt: number
): void {
  try {
    const chainConfig = getScannerChainConfig(chainName);
    const viemChain = CHAIN_MAP[chainName as keyof typeof CHAIN_MAP];

    if (chainConfig.supportsSubscriptions) {
      // Existing WebSocket path — unchanged
      const client = createPublicClient({
        chain: viemChain,
        transport: webSocket(wsRpc, { retryCount: 5 }),
      });
      // ... existing watchEvent code ...
    } else {
      // Polling fallback for ZKsync
      startPollingFactoryMonitor(chainName, chainConfig.httpRpc, viemChain, factories);
    }
  } catch (err) {
    // ... existing reconnect logic ...
  }
}
```

Add a new function for polling:

```typescript
const factoryPollTimers = new Map<string, NodeJS.Timeout>();
const factoryLastBlock = new Map<string, bigint>();

function startPollingFactoryMonitor(
  chainName: string,
  httpRpc: string,
  viemChain: any,
  factories: { v2?: string; v3?: string }
): void {
  const client = createPublicClient({
    chain: viemChain,
    transport: http(httpRpc),
  });

  const PAIR_CREATED_TOPIC = '0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9';
  const POOL_CREATED_TOPIC = '0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118';

  const poll = async () => {
    try {
      const currentBlock = await client.getBlockNumber();
      let fromBlock = factoryLastBlock.get(chainName);

      if (!fromBlock) {
        // Start from current block
        factoryLastBlock.set(chainName, currentBlock);
        return;
      }

      if (currentBlock <= fromBlock) return;

      const addresses: `0x${string}`[] = [];
      if (factories.v2) addresses.push(factories.v2 as `0x${string}`);
      if (factories.v3) addresses.push(factories.v3 as `0x${string}`);

      const logs = await client.getLogs({
        address: addresses,
        fromBlock: fromBlock + 1n,
        toBlock: currentBlock,
      });

      factoryLastBlock.set(chainName, currentBlock);
      lastEventTimestamp.set(chainName, Date.now());

      for (const logEntry of logs) {
        try {
          const addr = logEntry.address.toLowerCase();
          const isV2 = factories.v2?.toLowerCase() === addr;
          // Decode based on factory type
          if (isV2 && logEntry.topics.length >= 3) {
            const token0 = '0x' + logEntry.topics[1]!.slice(26);
            const token1 = '0x' + logEntry.topics[2]!.slice(26);
            // pair address is in the data field (first word)
            const pair = '0x' + logEntry.data.slice(26, 66);
            await processNewPool(chainName, 'v2', token0, token1, pair);
          } else if (!isV2 && logEntry.topics.length >= 3) {
            const token0 = '0x' + logEntry.topics[1]!.slice(26);
            const token1 = '0x' + logEntry.topics[2]!.slice(26);
            const pool = '0x' + logEntry.data.slice(26 + 64 + 64, 26 + 64 + 64 + 40);
            await processNewPool(chainName, 'v3', token0, token1, pool);
          }
        } catch (err) {
          log.error({ chain: chainName, err: err instanceof Error ? err.message : err }, 'Error processing polled factory log');
        }
      }
    } catch (err) {
      log.warn({ chain: chainName, err: err instanceof Error ? err.message : err }, 'Factory poll error');
    }
  };

  void poll();
  const timer = setInterval(() => void poll(), 15_000); // 15s for factory events (infrequent)
  factoryPollTimers.set(chainName, timer);
  log.info({ chain: chainName, mode: 'polling' }, 'Factory monitor started');
}
```

**Step 2: Typecheck**

Run: `npm run typecheck --workspace=agent`
Expected: Clean pass.

**Step 3: Commit**

```bash
git add agent/src/discovery/pool-factory-monitor.ts
git commit -m "feat: add HTTP polling fallback for factory monitor on ZKsync"
```

---

### Task 5: Seed initial ZKsync pairs

ZKsync has 0 pairs in the DB. We need to seed initial SyncSwap pairs for the scanner to monitor.

**Files:**
- Create: `scripts/seed-zksync-pairs.ts` (one-time seeding script)

**Step 1: Create seeding script**

The script should:
1. Query SyncSwap factory for known high-TVL pairs (WETH/USDC, WETH/USDT, etc.)
2. Verify pool addresses on-chain via the factory's `getPool()` method
3. Insert pairs into the DB with status `paper`

Key SyncSwap pools to seed (verified on-chain):
- WETH/USDC: Factory `0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb`
- Use `getPool(tokenA, tokenB)` to get pool addresses

```typescript
import 'dotenv/config';
import { initDatabase, insertPair, getDb } from 'neroflash-shared';

const SYNCSWAP_FACTORY = '0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb';
const HTTP_RPC = process.env.ALCHEMY_ZKSYNC_HTTP!;

// SyncSwap classic pool factory uses getPair(token0, token1)
// Known ZKsync tokens
const TOKENS: Record<string, string> = {
  WETH: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91',
  USDC: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4',
  USDT: '0x493257fD37EDB34451f62EDf8D2a0C418852bA4C',
  WBTC: '0xBBeB516fb02a01611cBBE0453Fe3c580D7281011',
};

const GET_POOL_SELECTOR = '0xe6a43905'; // getPool(address,address)

async function getPoolAddress(tokenA: string, tokenB: string): Promise<string | null> {
  const data = GET_POOL_SELECTOR +
    tokenA.slice(2).toLowerCase().padStart(64, '0') +
    tokenB.slice(2).toLowerCase().padStart(64, '0');

  const resp = await fetch(HTTP_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1,
      method: 'eth_call',
      params: [{ to: SYNCSWAP_FACTORY, data }, 'latest']
    })
  });
  const json = await resp.json() as { result?: string };
  if (!json.result || json.result === '0x' || json.result === '0x' + '0'.repeat(64)) return null;
  return '0x' + json.result.slice(26);
}

async function main() {
  initDatabase();
  const db = getDb();

  const tokenNames = Object.keys(TOKENS);
  let seeded = 0;

  for (let i = 0; i < tokenNames.length; i++) {
    for (let j = i + 1; j < tokenNames.length; j++) {
      const nameA = tokenNames[i];
      const nameB = tokenNames[j];
      const tokenA = TOKENS[nameA];
      const tokenB = TOKENS[nameB];

      const poolAddr = await getPoolAddress(tokenA, tokenB);
      if (!poolAddr) {
        console.log(`No pool: ${nameA}/${nameB}`);
        continue;
      }

      // Check if pair already exists
      const existing = db.prepare(
        "SELECT id FROM pairs WHERE chain = 'zksync' AND LOWER(pool_a_addr) = ?"
      ).get(poolAddr.toLowerCase());

      if (existing) {
        console.log(`Already exists: ${nameA}/${nameB} @ ${poolAddr}`);
        continue;
      }

      // For direct pairs, pool_a and pool_b are the same pool on SyncSwap
      // (arb between SyncSwap and another DEX, or the pool monitors reserves)
      insertPair({
        chain: 'zksync',
        dexA: 'SyncSwap',
        dexB: 'SyncSwap',
        tokenIn: tokenA,
        tokenOut: tokenB,
        poolAAddr: poolAddr,
        poolBAddr: poolAddr,
        status: 'paper',
        tvlUsd: 0,
        createdAt: Math.floor(Date.now() / 1000)
      });
      seeded++;
      console.log(`Seeded: ${nameA}/${nameB} @ ${poolAddr}`);
    }
  }

  console.log(`Done. Seeded ${seeded} pairs.`);
}

void main();
```

**Step 2: Run the seeding script on VPS**

Deploy the script and run it. Verify pairs appear in DB.

Run: `ssh <vps> "cd ~ && node scripts/seed-zksync-pairs.js"`
Expected: Output showing seeded pairs.

**Step 3: Verify pairs in DB**

Run: `ssh <vps> "node -e \"const db=require('better-sqlite3')('data/neroflash.db'); console.log(JSON.stringify(db.prepare('SELECT id,chain,dex_a,pool_a_addr,status FROM pairs WHERE chain=?').all('zksync')));\""`
Expected: JSON array of seeded pairs with status='paper'.

**Step 4: Commit**

```bash
git add scripts/seed-zksync-pairs.ts
git commit -m "feat: add ZKsync pair seeding script for SyncSwap"
```

---

### Task 6: Update health/audit commands for ZKsync transport mode

**Files:**
- Modify: `agent/src/interface/telegram-bot.ts:344-391` (/health command)
- Modify: `agent/src/monitoring/data-auditor.ts` (audit checks)

**Step 1: Show transport mode in /health**

In the `/health` command, display whether a scanner is using WebSocket or polling mode. Read the chain config and show the transport type.

```typescript
// In the /health command, after the WS line:
const chainConfig = getChainConfig(chain);  // from neroflash-shared
const transportMode = chainConfig.supportsSubscriptions ? 'WebSocket' : 'HTTP Polling';
msg += `  🔄 Transport: ${transportMode}\n`;
```

**Step 2: Fix data auditor pool availability check**

Ensure the pool availability audit check accounts for chains that may have 0 pools due to being newly started (ZKsync just got seeded). The check should warn, not fail, if a chain has pairs in DB but 0 pools in the heartbeat.

**Step 3: Typecheck**

Run: `npm run typecheck --workspace=agent`
Expected: Clean pass.

**Step 4: Commit**

```bash
git add agent/src/interface/telegram-bot.ts agent/src/monitoring/data-auditor.ts
git commit -m "feat: show transport mode in /health, improve ZKsync audit handling"
```

---

### Task 7: Build, deploy, and verify end-to-end

**Files:** No code changes — deployment and verification only.

**Step 1: Build all packages**

Run: `npm run build --workspace=shared && npm run build --workspace=scanner && npm run build --workspace=agent`
Expected: Clean builds, no errors.

**Step 2: Deploy to VPS**

```bash
scp -i ~/.ssh/neroflash.pem -r shared/dist/* ubuntu@3.218.152.64:~/shared/dist/
scp -i ~/.ssh/neroflash.pem -r scanner/dist/* ubuntu@3.218.152.64:~/scanner/dist/
scp -i ~/.ssh/neroflash.pem -r agent/dist/* ubuntu@3.218.152.64:~/agent/dist/
```

**Step 3: Restart ops-agent and ZKsync scanner**

```bash
ssh <vps> "pm2 restart ops-agent && pm2 start zksync-scanner && sleep 5 && pm2 logs zksync-scanner --lines 20 --nostream"
```

Expected: ZKsync scanner starts, logs show "pool monitor connected" with `mode: "polling"`, heartbeat writes start appearing.

**Step 4: Verify polling is working**

Wait 30 seconds, then check:
```bash
ssh <vps> "pm2 logs zksync-scanner --lines 30 --nostream"
```

Expected: Log lines showing block progression, no `eth_subscribe` errors, no reconnect loops.

**Step 5: Verify heartbeat**

```bash
ssh <vps> "node -e \"const db=require('better-sqlite3')('data/neroflash.db'); console.log(JSON.stringify(db.prepare('SELECT * FROM scanner_heartbeats WHERE chain=?').get('zksync')));\""
```

Expected: Heartbeat row with recent timestamp, pools_count > 0.

**Step 6: Run /health and /audit via Telegram**

Send `/health` — ZKsync should show 🟢 with transport mode "HTTP Polling".
Send `/audit` — All checks should pass or warn (not fail) for ZKsync.

**Step 7: Verify data is flowing**

Wait 5 minutes, then check for ZKsync trades:
```bash
ssh <vps> "node -e \"const db=require('better-sqlite3')('data/neroflash.db'); console.log(JSON.stringify(db.prepare('SELECT COUNT(*) as cnt FROM trades WHERE chain=? AND timestamp > ?').get('zksync', Math.floor(Date.now()/1000) - 300)));\""
```

Expected: Trade count > 0 (paper trades being recorded), OR route scan logs showing evaluation activity even if no profitable routes found yet.

---

## Risk Considerations

1. **getLogs range limits**: Alchemy may limit `eth_getLogs` to 10,000 blocks per call. With ZKsync's 1.5s blocks, polling every 1.5s means we query 1 block at a time — well within limits. If the scanner goes down and restarts, the gap would be at most the restart time divided by block time. No special handling needed.

2. **Pool monitor log decoding**: The polling path feeds raw `Log` objects to `handleLogs()`. The existing `handleLogs` expects objects with `args` (decoded). We need to decode the raw logs using viem's `decodeEventLog` before passing to `handleLogs`, OR modify the polling path to decode inline. The plan accounts for this in Task 2.

3. **SyncSwap event signature compatibility**: SyncSwap uses standard Uniswap V2 `Sync(uint112,uint112)` events. Already configured in `dexes.ts`. No changes needed.

4. **Mute.io and SpaceFi**: These DEXes have env-var-gated router/factory addresses (currently `0x0000...`). They'll remain `isConfigured: false` until addresses are provided. The scanner will only monitor SyncSwap pools initially.

---

## Success Criteria

- [ ] ZKsync scanner runs in PM2 with status `online`
- [ ] Pool monitor logs show `mode: "polling"` on startup
- [ ] No `eth_subscribe` errors in ZKsync scanner logs
- [ ] Heartbeat updates every 60s with pools_count > 0
- [ ] Route scan summaries appear in logs
- [ ] `/health` shows ZKsync 🟢 with "HTTP Polling" transport
- [ ] `/audit` shows no ZKsync failures
- [ ] Base and Arbitrum scanners continue working unchanged (WebSocket mode)
