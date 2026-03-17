# Codex Phase 2 Guide — Agents A & B

> You are a Codex (GPT-5.4) instance working on NeroFlash. This file tells you exactly what to build, in what order, and when to stop. Read the referenced files before writing any code.

---

## Which Agent Are You?

You operate as **two agents** on separate branches. Determine which one you are based on your branch:

- **Agent A** — branch `agent-a/contracts`, workspace `contracts/`
- **Agent B** — branch `agent-b/scanner`, workspace `scanner/`

If you're unsure, run `git branch --show-current`.

---

## Before You Start (BOTH agents)

1. Pull latest main into your branch: `git pull origin main`
2. Read `MEMORY.md` (root) — the single source of truth for project state
3. Read `docs/SPEC.md` — full technical specification

---

# Agent A: Contract Deployment + ABI Export

## Read First
- `docs/SPEC.md` Section 2
- `contracts/src/FlashArbExecutor.sol`
- `contracts/deploy/config.ts`, `contracts/deploy/deploy.ts`, `contracts/deploy/verify.ts`

## Tasks (do in this order)

### A-P2-1: Export ABI to shared (PRIORITY — unblocks Agent B)
1. Compile: `npx hardhat compile`
2. Create `shared/src/abis/` directory
3. Extract ONLY the `abi` array from `contracts/artifacts/src/FlashArbExecutor.sol/FlashArbExecutor.json` and save to `shared/src/abis/FlashArbExecutor.json`
4. Add export to `shared/src/index.ts`:
   ```typescript
   export { default as FlashArbExecutorABI } from './abis/FlashArbExecutor.json';
   ```
5. Ensure `shared/tsconfig.json` has `"resolveJsonModule": true`

### A-P2-2: Deploy to Base Mainnet
Use existing `contracts/deploy/deploy.ts` and `contracts/deploy/config.ts`. Env vars needed:
- `DEPLOYER_PRIVATE_KEY`
- `API_KEY_RAW` (hashed via keccak256 for constructor)
- `ALCHEMY_BASE_HTTP`

Deploy to Base (chainId 8453). Save output to `contracts/deployments/base.json`:
```json
{ "address": "0x...", "chainId": 8453, "deployer": "0x...", "txHash": "0x...", "timestamp": "..." }
```

If env vars are missing and you cannot deploy, still complete A-P2-1 (ABI export) and note the blocker in `MEMORY.md` Known Issues.

### A-P2-3: Post-Deployment Verification
Run `contracts/deploy/verify.ts` against Base deployment. Verify:
- WETH = `0x4200000000000000000000000000000000000006`
- AAVE_POOL = `0xA238Dd80C259a72e81d7e4664a9801593F98d1c5`
- Routers whitelisted: Aerodrome (`0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43`), UniV3 (`0x2626664c2603336E57B271c5C0b26F421741e481`)
- `getStatus()` and `getRiskParams()` return expected defaults

## When Done
1. Commit on `agent-a/contracts` with descriptive message
2. Update `MEMORY.md` — check off A items in Phase 2, add log entries with timestamps
3. **STOP. Do NOT deploy to Arbitrum or ZKsync (Phase 3).**

## Boundaries
- Only modify files in `contracts/` and `shared/src/abis/` + `shared/src/index.ts`
- Do not touch `scanner/`, `agent/`, or `infra/`

---

# Agent B: Scanner Execution Pipeline

## Read First
- `docs/SPEC.md` Section 3
- `contracts/src/FlashArbExecutor.sol` — understand `ArbParams` struct and `execute()` interface
- `shared/src/types.ts` — use these types, do NOT redefine them
- `shared/src/constants.ts` — chain configs, DEX configs, token addresses
- `shared/src/db.ts` — `insertTrade()`, `getSystemState()` functions
- `scanner/src/core/pool-monitor.ts` — your Phase 1 pool monitor
- `scanner/src/core/price-registry.ts` — your Phase 1 price registry

## Tasks (do in this order)

### B-P2-1: Swap Simulator (core/swap-simulator.ts) — MOST CRITICAL FILE
Do NOT use spot price comparison. Simulate actual swap math.

**V2 (Uniswap V2 / Aerodrome V2):**
```
amountOut = (reserveOut * amountIn * (10000 - feeBps)) / (reserveIn * 10000 + amountIn * (10000 - feeBps))
```

**V3 (single-tick MVP):**
- token0→token1: `amountOut = amountIn * (sqrtPriceX96)^2 / 2^192`, then deduct fee
- token1→token0: inverse
- Bound by current tick liquidity
- Return partial fill if amountIn exceeds tick range

Exports:
```typescript
simulateV2Swap(reserve0: bigint, reserve1: bigint, amountIn: bigint, feeBps: number, zeroForOne: boolean): bigint
simulateV3Swap(sqrtPriceX96: bigint, liquidity: bigint, tick: number, amountIn: bigint, feeBps: number, zeroForOne: boolean): bigint
```

**Unit tests (core/swap-simulator.test.ts):**
- V2: known reserves → verify output matches manual calc
- V3: known sqrtPriceX96/liquidity → verify output
- Edge cases: zero input, zero reserves

### B-P2-2: Route Finder (core/route-finder.ts)
Uses PriceRegistry + SwapSimulator.

**Direct (2-hop):** Same pair on 2+ DEXs → simulate buy A / sell B and reverse → keep profitable direction.
**Triangular (3-hop):** A→B→C→A cycles (e.g., WETH→USDC→DAI→WETH). Early-exit if step 1 output < input * 0.99.

Export: `findRoutes(registry: PriceRegistry, chain: string, flashAmount: bigint): Route[]`
Sort by expectedProfitUsd descending. Use `Route` type from `shared/src/types.ts`.

### B-P2-3: Profitability Calculator (core/profitability.ts)
```
net = grossProfit - (flashAmount * 0.0005) - (gasUnits * gasPriceWei / 1e18 * ethPriceUsd)
```
- Gas units: 300K (2-hop), 450K (3-hop)
- ETH price: hardcode $3000 for MVP
- MIN_PROFIT_USD from env (default $0.50)

Export: `checkProfitability(route: Route, gasPriceWei: bigint, ethPriceUsd: number): ProfitabilityResult`

### B-P2-4: TX Builder (execution/tx-builder.ts)
Build `ArbParams` matching contract struct (see `FlashArbExecutor.sol` lines 102-120):
- `baseToken`: route.inputToken (WETH)
- `amountIn`: route.inputAmount
- `steps[]`: map route steps to SwapStep structs with `dexType`, `router`, `tokenIn`, `tokenOut`, `fee`, `amountOutMin` (simulated * 0.995), `extraData`
- `minProfit`: 0 (contract reverts if unprofitable)
- `deadline`: now + 120 seconds
- `useFlashLoan`: true
- `revertOnFailure`: true

**ABI dependency:** If `shared/src/abis/FlashArbExecutor.json` exists (Agent A ships this), import it. If not available yet, manually define the ABI for `execute(bytes32,ArbParams)` from the contract source. Add a `// TODO: replace with shared ABI when available` comment.

Export: `buildArbTx(route: Route, chain: ChainConfig): { to: Address, data: Hex, value: 0n }`

### B-P2-5: TX Submitter (execution/tx-submitter.ts)
- `viem` walletClient from `DEPLOYER_PRIVATE_KEY`
- Send tx, wait receipt, parse `ArbExecuted` event from logs
- Log result to DB via `insertTrade()` from `neroflash-shared`
- Local nonce: increment on send, sync from chain every 100 txs

Export: `submitTransaction(txData, chain): Promise<TradeResult>`

### B-P2-6: Gas Estimator (execution/gas-estimator.ts)
- `publicClient.getGasPrice()` or env default
- Gas limits: 300K (2-step), 450K (3-step), 600K (4+)
- Convert to USD: `gasUnits * gasPriceWei / 1e18 * 3000`

Export: `estimateGas(chain, stepCount): Promise<GasEstimate>`

### B-P2-7: Entry Point with Paper Mode (index.ts)
Wire everything:
1. CLI args: `--chain base|arbitrum|zksync`, `--paper` flag
2. Init DB from shared
3. Start pool monitor (Phase 1) for selected chain
4. On each pool event: update registry → find routes → check profitability
5. If profitable + NOT paper: build tx → submit → log
6. If profitable + paper: log to trades table with `status='paper'`, `tx_hash=null`, `actual_pnl=0`
7. Check `system_state.system_paused` every 10s — skip execution if paused
8. Graceful SIGTERM shutdown

**The scanner MUST work in `--paper` mode on Base by end of Phase 2.**

### B-P2-8: Trade Logger (data/trade-logger.ts)
Wrapper around `insertTrade()` from shared/db.ts. Maps scanner types to Trade type:
`chain, timestamp, pair_id, route_type, flash_amount, expected_pnl, actual_pnl, gas_cost, flash_fee, tx_hash, status, detection_ms, execution_ms, block_number`

## When Done
1. Commit on `agent-b/scanner` with descriptive message
2. Update `MEMORY.md` — check off B items in Phase 2, add log entries
3. **STOP. Do NOT build Arbitrum/ZKsync-specific configs (Phase 3).**

## Boundaries
- Only modify files in `scanner/`
- Import from `neroflash-shared` (linked via `"neroflash-shared": "link:../shared"` in scanner/package.json)
- Do not touch `contracts/`, `agent/`, or `infra/`
- Use `pino` for structured logging
- Strict TypeScript — no `any` except ABI defs
- All RPC calls must handle errors (timeout, rate limit, reverts)

---

# Coordination Notes (Both Agents)

- **Dependency:** A-P2-1 (ABI export) soft-unblocks B-P2-4 (tx-builder). Agent B should build swap-simulator and route-finder first (no ABI needed), then check if ABI is available when reaching tx-builder.
- **Branch protocol:** Commit on your branch only. The orchestrator (Opus) merges to main.
- **MEMORY.md:** Update after completing all tasks. Use format: `[YYYY-MM-DD HH:MM UTC] Agent X: description`
- **If blocked:** Note the blocker in MEMORY.md Known Issues section and proceed with non-blocked tasks.
