# Codex Bugfix Assignment — Scanner Fixes

> You are a Codex (GPT-5.4) instance working on NeroFlash. Branch: `fix/scanner-bugs`. Workspace: `scanner/`.
> This file tells you exactly what to fix, in what order, and when to stop.

---

## Before You Start

1. Create your branch from `fix/bugfix-phase3` (NOT main):
   ```bash
   git fetch origin
   git checkout fix/bugfix-phase3
   git checkout -b fix/scanner-bugs
   ```
2. Read `shared/src/db.ts` — the row mapper has been added. All `SELECT *` queries now return camelCase objects matching TypeScript interfaces. You do NOT need to handle snake_case conversion.
3. Read `shared/src/constants.ts` — chain configs, trading parameters.

---

## Tasks (7 issues, do in this order)

### FIX-1: Timestamp in trade-logger.ts (CRITICAL)

**File:** `scanner/src/data/trade-logger.ts:20`
**Bug:** `timestamp: Date.now()` stores milliseconds. DB and all consumers expect Unix seconds.

**Fix:**
```typescript
timestamp: Math.floor(Date.now() / 1000),
```

### FIX-12: Centralize ETH Price (do before FIX-3, FIX-4)

**Bug:** `ETH_PRICE_USD = 3_000` is hardcoded in 3 files:
- `scanner/src/index.ts:26`
- `scanner/src/core/route-finder.ts:7`
- `scanner/src/execution/gas-estimator.ts:4`

**Fix:**
1. Create `scanner/src/config/eth-price.ts`:
```typescript
// Centralized ETH price — single source of truth for the scanner.
// TODO: Replace with live oracle feed (e.g., Chainlink) in production.
export const ETH_PRICE_USD = Number(process.env.ETH_PRICE_USD ?? 3_000);
```

2. In all 3 files above, replace the local `const ETH_PRICE_USD = 3_000;` with:
```typescript
import { ETH_PRICE_USD } from '../config/eth-price'; // or correct relative path
```

Adjust import paths per file:
- `index.ts`: `'./config/eth-price'`
- `route-finder.ts`: `'../config/eth-price'`
- `gas-estimator.ts`: `'../config/eth-price'`

### FIX-3: pairId Hardcoded to 0 in route-finder.ts

**File:** `scanner/src/core/route-finder.ts:173` — `pairId: 0`
**Bug:** Every route gets `pairId: 0`, so all trades log against a nonexistent pair.

**Fix:** The `createRoute` function needs to accept and pass through a `pairId`. Since routes are built from pool pairs, look up the pair from the DB.

1. Add import at top of `route-finder.ts`:
```typescript
import { getDb } from 'neroflash-shared';
```

2. Add a helper to look up pairId by pool addresses:
```typescript
function lookupPairId(poolA: string, poolB: string): number {
  const db = getDb();
  const row = db.prepare(
    'SELECT id FROM pairs WHERE (pool_a_addr = ? AND pool_b_addr = ?) OR (pool_a_addr = ? AND pool_b_addr = ?)'
  ).get(poolA, poolB, poolB, poolA) as { id: number } | undefined;
  return row?.id ?? 0;
}
```

3. Update `createRoute` to accept `pairId`:
```typescript
function createRoute(
  type: Route["type"],
  inputAmount: bigint,
  inputToken: string,
  output: bigint,
  steps: SwapStep[],
  pairId: number
): Route {
  // ... existing code ...
  return { type, steps, inputToken, inputAmount, expectedOutput: output, expectedProfitUsd: profitUsd, netProfitUsd: profitUsd, pairId };
}
```

4. In `buildDirectRoute`, call `lookupPairId(entryPool.poolAddress, exitPool.poolAddress)` and pass to `createRoute`.
5. In triangular routes, pass `0` (triangular routes don't map to a single pair).

### FIX-4: minProfit: 0n in tx-builder.ts (CRITICAL — would execute unprofitable trades)

**File:** `scanner/src/execution/tx-builder.ts:35`
**Bug:** `minProfit: 0n` means the contract won't revert on zero-profit trades. The profitability check runs in the scanner, but if pool state changes between check and execution, you'd execute at a loss.

**Fix:** Derive `minProfit` from the route's expected profit with a safety margin:
```typescript
import { parseEther } from 'viem';
import { ETH_PRICE_USD } from '../config/eth-price';

// In buildArbTx(), replace minProfit: 0n with:
// Convert expected profit USD to wei, then apply 50% safety margin
const expectedProfitWei = parseEther((route.expectedProfitUsd / ETH_PRICE_USD).toFixed(18));
const minProfit = expectedProfitWei / 2n; // 50% of expected — allows for slippage but prevents losses
```

### FIX-10: No Retry Logic in tx-submitter.ts

**File:** `scanner/src/execution/tx-submitter.ts`
**Bug:** Single attempt, no retry on transient failures (RPC timeouts, nonce errors).

**Fix:** Add retry wrapper with exponential backoff. Create a utility or add inline:

1. Add retry helper at top of file:
```typescript
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1_000;

async function withRetry<T>(
  fn: () => Promise<T>,
  retries: number = MAX_RETRIES
): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      // Don't retry on non-transient errors
      if (isNonRetryable(lastError)) throw lastError;
      if (attempt < retries) {
        const delay = BASE_DELAY_MS * Math.pow(2, attempt);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError!;
}

function isNonRetryable(error: Error): boolean {
  const msg = error.message.toLowerCase();
  // Don't retry on revert, insufficient funds, or invalid params
  return msg.includes('revert') ||
    msg.includes('insufficient funds') ||
    msg.includes('invalid params') ||
    msg.includes('execution reverted');
}
```

2. Wrap the core of `submitTransaction` in `withRetry`:
```typescript
export async function submitTransaction(
  txData: SubmitTxData,
  chain: ChainConfig
): Promise<TradeResult> {
  return withRetry(async () => {
    // ... existing implementation (lines 42-82) ...
  });
}
```

### FIX-16: RPC Clients Created Per Call

**Files:** `scanner/src/execution/gas-estimator.ts:27`, `scanner/src/execution/tx-submitter.ts:44-50`
**Bug:** `createPublicClient()` and `createWalletClient()` are called on every invocation. This wastes resources and can hit rate limits.

**Fix:** Use singleton caches.

1. In `gas-estimator.ts`, add a client cache:
```typescript
import type { PublicClient } from 'viem';

const clientCache = new Map<string, PublicClient>();

function getPublicClient(chain: ChainConfig): PublicClient {
  const existing = clientCache.get(chain.name);
  if (existing) return existing;
  const client = createPublicClient({ transport: http(chain.httpRpc) });
  clientCache.set(chain.name, client);
  return client;
}
```
Replace the inline `createPublicClient` call in `estimateGas` with `getPublicClient(chain)`.

2. In `tx-submitter.ts`, similarly cache both clients:
```typescript
const publicClients = new Map<string, PublicClient>();
const walletClients = new Map<string, WalletClient>();

function getClients(chain: ChainConfig) {
  const privateKey = getPrivateKey();
  const account = privateKeyToAccount(privateKey);

  if (!publicClients.has(chain.name)) {
    publicClients.set(chain.name, createPublicClient({ transport: http(chain.httpRpc) }));
  }
  if (!walletClients.has(chain.name)) {
    walletClients.set(chain.name, createWalletClient({ account, transport: http(chain.httpRpc) }));
  }

  return {
    publicClient: publicClients.get(chain.name)!,
    walletClient: walletClients.get(chain.name)!,
    account
  };
}
```
Replace the inline client creation in `submitTransaction` with `getClients(chain)`.

### FIX-17: Nonce Race Condition

**File:** `scanner/src/execution/nonce-manager.ts`
**Bug:** `next()` is async but has no mutex. Concurrent calls could read the same nonce before either increments it.

**Fix:** Add a simple async mutex:
```typescript
export class NonceManager {
  private currentNonce?: number;
  private sendsSinceSync = 0;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly publicClient: PublicClient,
    private readonly account: Address
  ) {}

  async next(): Promise<number> {
    // Serialize access — each call waits for the previous to complete
    const release = await this.acquire();
    try {
      if (this.currentNonce === undefined || this.sendsSinceSync >= 100) {
        await this.sync();
      }
      const nonce = this.currentNonce as number;
      this.currentNonce = nonce + 1;
      this.sendsSinceSync += 1;
      return nonce;
    } finally {
      release();
    }
  }

  private acquire(): Promise<() => void> {
    let release: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    const prev = this.pending;
    this.pending = next;
    return prev.then(() => release!);
  }

  async sync(): Promise<void> {
    this.currentNonce = Number(
      await this.publicClient.getTransactionCount({
        address: this.account,
        blockTag: "pending"
      })
    );
    this.sendsSinceSync = 0;
  }
}
```

---

## When Done

1. Commit all changes on `fix/scanner-bugs` with message:
   ```
   fix(scanner): resolve 7 bugs — timestamp, pairId, minProfit, retry, ETH price, singletons, nonce mutex
   ```
2. **STOP. Do NOT merge to main or fix/bugfix-phase3. The orchestrator (Opus) handles merges.**

## Boundaries

- Only modify files in `scanner/`
- Exception: You may create `scanner/src/config/eth-price.ts` (new file)
- Do NOT modify `shared/`, `agent/`, `contracts/`, or `infra/`
- Strict TypeScript — no `any` types
- All new code must handle errors appropriately
