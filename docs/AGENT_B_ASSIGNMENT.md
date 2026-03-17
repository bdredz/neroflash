# Agent B Assignment: Scanner Bot + Execution Layer

**Model:** Codex (GPT-5.4)
**Branch:** `agent-b/scanner`
**Workspace:** `scanner/`
**Dependencies:** Agent D shared/src/types.ts and db.ts (stub if not ready). Agent A ABI (use existing contract ABI initially).

## Read First
- `docs/SPEC.md` Sections 3 and 2.5-2.6
- `contracts/src/FlashArbExecutor.sol` — understand ArbParams struct and execute() interface

## Overview
Build the brain of NeroFlash: off-chain system that monitors DEX pools real-time, detects arb opportunities, simulates swap outcomes, submits profitable transactions. Runs as long-lived Node.js process per chain. Must be fast (detect-to-submit <1s), reliable (reconnect on WS drops), safe (never submit unverified-profitable tx).

## Tasks

### B1: Project Scaffolding
scanner/package.json: viem, better-sqlite3, pino, dotenv
scanner/tsconfig.json: ES2022, strict mode

### B2: Chain Config (config/chains.ts)
ChainConfig type with: name, chainId, wsRpc, httpRpc, contractAddress, weth, usdc, blockTimeMs, avgGasCostUsd, flashLoanFeeBps. Configs for Base, Arbitrum, ZKsync.

### B3: DEX Config (config/dexes.ts)
DexConfig type with: name, type (v2/v3/slipstream/syncswap), routerAddress, factoryAddress, dexTypeId (maps to contract constants 0-4), defaultFeeBps, poolEventAbi. All DEXs from SPEC.md.

### B4: Pool Monitor (core/pool-monitor.ts)
- viem createPublicClient with WebSocket
- Subscribe V2 pools to Sync(reserve0, reserve1)
- Subscribe V3 pools to Swap(..., sqrtPriceX96, liquidity, tick)
- Update price registry on each event, trigger route evaluation
- Handle WS disconnects with exponential backoff (1s, 2s, 4s, 8s, max 30s)
- MUST support dynamic add/remove of pools (ops agent adds discovered pools)

### B5: Price Registry (core/price-registry.ts)
In-memory PoolState store: poolAddress, chain, dex, token0, token1, reserve0/1 (V2), sqrtPriceX96/tick/liquidity (V3), feeBps, lastUpdated.
Methods: updatePool(), getPool(), getAllPoolsForPair()

### B6: Swap Simulator (core/swap-simulator.ts) — MOST CRITICAL FILE
V2: amountOut = (reserveOut * amountIn * (10000 - feeBps)) / (reserveIn * 10000 + amountIn * (10000 - feeBps))
V3: Walk ticks using sqrtPriceX96, liquidity, tick. Single-tick range OK for MVP.
MUST include unit tests verifying against known Uniswap examples.
DO NOT use spot price — simulate actual swap math.

### B7: Route Finder (core/route-finder.ts)
Route type: { type, steps, inputToken, inputAmount, expectedOutput, expectedProfitUsd, netProfitUsd, pairId }
Direct routes: same pair on 2+ DEXs, check buy A sell B profitable.
Triangular: 3-token cycle A->B->C->A.
Early-exit if first swap already shows unprofitable.

### B8: Profitability (core/profitability.ts)
net = grossProfit - (flashAmount * 0.0005) - (gasUnits * gasPrice)
Return { netProfitUsd, profitable } based on MIN_PROFIT_USD threshold.

### B9: TX Builder (execution/tx-builder.ts)
Construct ArbParams matching contract interface:
- baseToken, amountIn, steps[], minProfit=0, deadline=now+120s, useFlashLoan=true, revertOnFailure=true
- amountOutMin per step = simulated output * 0.995 (0.5% slippage buffer)

### B10: TX Submitter (execution/tx-submitter.ts)
viem walletClient: encode execute(apiKey, arbParams), estimate gas, submit with maxFeePerGas/maxPriorityFeePerGas, wait receipt, parse events, log to DB.
Local nonce counter with periodic chain sync.

### B11: Gas Estimator (execution/gas-estimator.ts)
Per-chain gas prices. ~300K gas for 2-hop, ~450K for 3-hop. Returns gasPriceWei, gasLimit, gasCostUsd.

### B12: Trade Logger (data/trade-logger.ts)
Log every attempt to trades table via shared/db.ts.

### B13: Entry Point (index.ts)
Wire all together. --chain arg selects chain. --paper flag skips tx submission (logs what would execute). Graceful SIGTERM shutdown.

## Deliverables
1. Complete scanner/ with all files
2. Working --paper mode monitoring Base pools and logging opportunities
3. Working live mode submitting to deployed contract
4. Structured pino logs for every event

## Quality
- Strict TypeScript, no any types except ABI defs
- All chain interactions handle errors (RPC timeout, reverts)
- WS reconnection with exponential backoff
- Swap simulator has unit tests
- No hardcoded addresses
- Memory bounded (cap max pairs)
