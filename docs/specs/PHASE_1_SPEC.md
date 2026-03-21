# NeroFlash — L2 Flash Loan Arbitrage System

## Technical Specification v1.0 | Nero AI Consulting LLC | March 2026

---

# 1. System Overview

NeroFlash is an autonomous flash-loan-powered arbitrage engine that detects and exploits price discrepancies across DEXs on Ethereum L2 networks. It borrows capital via Aave V3 flash loans, executes multi-step token swaps, repays the loan + fees, and captures the spread. If no profit exists, the transaction reverts atomically — costing only gas (~$0.002 on L2).

**Target: 40 wins/day across 3 chains by week 5-6.**

## Architecture (4 Layers)

| Layer | Tech | Function |
|-------|------|----------|
| Smart Contract | Solidity 0.8.24, Hardhat | Executes swaps via flash loans. One deployment per chain. |
| Scanner Bot | TypeScript, Node.js, viem | Monitors DEX pools, detects opportunities, fires transactions. |
| Operations Agent | TypeScript, Node.js | KPI tracking, pair lifecycle, parameter optimization, auto-scaling. |
| Human Interface | Telegram Bot API | Approvals, alerts, daily summaries, kill switch. |

## Data Flow

1. Scanner connects to DEX pool contracts via WebSocket (viem), receives real-time Swap/Sync events
2. On each event, Scanner recalculates pool reserves and spot prices
3. If price divergence exceeds profitability threshold (spread > gas + 0.05% flash loan fee), Scanner constructs ArbParams
4. Scanner submits tx calling contract execute() with the ArbParams
5. Contract borrows from Aave, executes swap steps, repays Aave, sends profit to owner. If unprofitable, entire tx reverts.
6. Scanner logs result. Operations Agent updates KPIs.

---

# 2. Smart Contract Layer

## 2.1 Base Contract

The FlashArbExecutor contract (at contracts/src/FlashArbExecutor.sol) is the existing codebase. It supports:
- Uniswap V2, Uniswap V3 (single + multi-hop), Balancer, Curve swaps
- Aave V3 flash loan integration
- Router whitelisting with self-call prevention
- Reentrancy protection
- API key auth with brute-force lockout (5 failures auto-pause)
- Trade cooldowns, daily loss caps, withdrawal timelocks

## 2.2 Required Bug Fixes

### Bug Fix #1: totalProfit Accounting (Flash Loan Path)
File: executeOperation() (line ~262-265)
Problem: Profit is transferred to owner before totalProfit is incremented. The Operations Agent reads totalProfit for KPI tracking, creating inflated numbers over time.
Fix: Add a totalProfitTransferred state variable. After _safeTransfer(asset, owner, profit), set totalProfitTransferred += profit.

### Bug Fix #5: Minimum Deadline Buffer
File: _validateParams() (line ~423)
Problem: No minimum future buffer on deadline.
Fix: Add after existing deadline check:
if (params.deadline < block.timestamp + 30) revert InvalidParams("Deadline buffer too short");

## 2.3 Constructor Refactor

WETH and AAVE_POOL must change from hardcoded constants to immutable constructor parameters so the same source deploys to all chains.

## 2.4 Chain Deployments

| Parameter | Base (8453) | Arbitrum (42161) | ZKsync Era (324) |
|-----------|-------------|------------------|-------------------|
| WETH | 0x4200000000000000000000000000000000000006 | 0x82aF49447D8a07e3bd95BD0d56f35241523fBab1 | 0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91 |
| Aave V3 Pool | 0xA238Dd80C259a72e81d7e4664a9801593F98d1c5 | 0x794a61358D6845594F94dc1DB02A252b5b4814aD | 0x78e30497A3c7527d953C6B1E3541b021A98Ac43c |
| Block Time | ~200ms (Flashblocks) | ~250ms | ~1-2s |
| Gas/Tx | <$0.005 | <$0.01 | <$0.01 |

## 2.5 DEX Routers to Whitelist

### Base
- Aerodrome Slipstream (V3): 0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43
- Uniswap V3: 0x2626664c2603336E57B271c5C0b26F421741e481
- BaseSwap, DackieSwap for long-tail

### Arbitrum
- Uniswap V3: 0xE592427A0AEce92De3Edee1F18E0157C05861564
- Camelot V3: 0x1F721E2E82F6676FCE4eA07A5958cF098D339e18
- Trader Joe V2.1, SushiSwap

### ZKsync Era
- SyncSwap: 0x2da10A1e27bF85cEdD8FFb1AbBe97e53391C0295
- Mute.io, SpaceFi

## 2.6 Key Token Addresses

### Base (8453)
WETH:   0x4200000000000000000000000000000000000006
USDC:   0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
USDbC:  0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA
DAI:    0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb
cbBTC:  0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf

### Arbitrum (42161)
WETH:   0x82aF49447D8a07e3bd95BD0d56f35241523fBab1
USDC:   0xaf88d065e77c8cC2239327C5EDb3A432268e5831
USDT:   0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9
DAI:    0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1

### ZKsync Era (324)
WETH:   0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91
USDC:   0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4

---

# 3. Scanner Bot

## 3.1 File Structure
scanner/src/
  index.ts
  config/chains.ts, dexes.ts, tokens.ts
  core/pool-monitor.ts, price-registry.ts, route-finder.ts, profitability.ts, swap-simulator.ts
  execution/tx-builder.ts, tx-submitter.ts, gas-estimator.ts, nonce-manager.ts
  data/db.ts, trade-logger.ts
  utils/abi.ts, constants.ts, logger.ts

## 3.2 Pool Monitoring Events

| DEX Type | Event | Data |
|----------|-------|------|
| Uniswap V2 / Aerodrome V2 | Sync(reserve0, reserve1) | Reserves, recalc spot |
| Uniswap V3 / Aerodrome Slipstream | Swap(..., sqrtPriceX96, ...) | sqrtPrice, tick, liquidity |
| Camelot V3 | Swap(..., price, ...) | Similar to Uni V3 |
| Trader Joe V2.1 | Swap(..., amountsIn, amountsOut) | Bin-based pricing |
| SyncSwap | Swap(...) | Reserves via getReserves() |

## 3.3 Swap Simulation

### V2: amountOut = (reserveOut * amountIn * (10000 - feeBps)) / (reserveIn * 10000 + amountIn * (10000 - feeBps))
### V3: Walk tick ranges using sqrtPriceX96, current tick, liquidity. Single-tick range for MVP.

CRITICAL: Simulate actual swap math, not spot price comparison.

## 3.4 Route Types
- Direct (2-hop): Same pair on 2 DEXs
- Triangular (3-hop): A->B->C->A
- Cross-DEX-type (2-hop): Same pair on V2 vs V3 pool types
- Stablecoin micro (3-hop): USDC->USDbC->DAI->USDC

## 3.5 Profitability
net_profit = gross_profit - (flash_amount * 0.0005) - (gas_units * gas_price)
Execute if net_profit > MIN_PROFIT_USD

---

# 4. Operations Agent

## 4.1 File Structure
agent/src/
  index.ts
  kpi/engine.ts, metrics.ts
  decisions/pair-lifecycle.ts, parameter-optimizer.ts, chain-allocator.ts, anomaly-detector.ts
  discovery/pool-factory-monitor.ts, liquidity-filter.ts, pair-scorer.ts
  interface/telegram-bot.ts, dashboard-api.ts
  data/audit-log.ts

## 4.2 KPIs
| KPI | Formula | Window | Auto-Action |
|-----|---------|--------|-------------|
| Pair Win Rate | wins/attempts | 48hr | <5% deprioritize; <1% remove |
| Pair EV | (win_rate*avg_profit)-((1-win_rate)*avg_gas) | 48hr | <$0 remove |
| Hourly Throughput | wins/hours | 24hr | <1.0 expand pairs |
| Gas Efficiency | gas/profit | Daily | >15% tighten threshold |
| Chain Performance | wins*avg_profit | 7day | Allocate priority |
| Daily Net P&L | profits-gas-fees | Daily | <$0 x2 days auto-pause |

## 4.3 Pair Lifecycle
DISCOVERED->PAPER->LIVE->OPTIMIZED or DEGRADED->ARCHIVED
- Paper->Live: 50 reps, >8% win rate, >$0.50 EV
- Live->Optimized: 200 reps, >10% win rate, >$1.00 EV
- Live->Degraded: <5% win rate 48hr
- Degraded->Archived: <1% for 7 days

## 4.4 Auto vs Human
| Auto | Human Approval |
|------|---------------|
| Pair promotion/demotion | New chain deployment |
| Flash loan sizing | Max trade amount increase |
| Min profit threshold | Resume after emergency pause |
| Emergency pause | |

---

# 5. Database Schema (SQLite)

trades: id, chain, timestamp, pair_id, route_type, flash_amount, expected_pnl, actual_pnl, gas_cost, flash_fee, tx_hash, status, detection_ms, execution_ms, block_number
pairs: id, chain, dex_a, dex_b, token_in, token_out, pool_a_addr, pool_b_addr, status, tvl_usd, win_rate_48h, ev_48h, total_reps, live_reps, flash_size, last_trade, created_at, promoted_at, archived_at
agent_decisions: id, timestamp, decision, pair_id, chain, reasoning, old_value, new_value
daily_summary: date, total_wins, total_attempts, gross_profit, gas_spent, flash_fees, net_profit, active_pairs, pairs_promoted, pairs_archived
system_state: key, value

---

# 6. Infrastructure
- RPC: Alchemy Growth (3 chains) $49/mo
- VPS #1 NYC: Base scanner + ops agent + Telegram $24/mo
- VPS #2 NYC: Arb + ZKsync scanners $24/mo
- Total: ~$97/mo

---

# 7. Dependencies
viem ^2.x, hardhat ^2.x, better-sqlite3 ^11.x, telegraf ^4.x, pm2 ^5.x, dotenv ^16.x, pino ^9.x
