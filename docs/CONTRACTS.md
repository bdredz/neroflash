# Smart Contract Status

> Deployment state and requirements for the FlashArbExecutor contract.
> Updated: 2026-03-22

---

## Current State

| Chain | Status | Address | Date |
|-------|--------|---------|------|
| **Base** | ✅ **DEPLOYED** | `0xD1F1D2882a7022429845019f04441E9E628D989B` | 2026-03-22 |
| **Arbitrum** | ✅ **DEPLOYED** | `0xD1F1D2882a7022429845019f04441E9E628D989B` | 2026-03-22 |

### Base Deployment Details
- **Deployer/Owner:** `0x7Cf82A5420BC5B05AA6eeBDed3b663226cD82208`
- **TX:** `0x296cba1aa2739e0743485918c3793dd5a84453affd762f297332bc4bc07b6457`
- **Routers whitelisted:** Aerodrome (`0xcF77...E43`), Uniswap V3 (`0x2626...481`)
- **Risk params:** 10 ETH max trade, 0.5 ETH daily loss cap, 10s cooldown
- **Scanner mode:** Paper (collecting data, will go live via `/golive base`)

### Arbitrum Deployment Details
- **Deployer/Owner:** `0x7Cf82A5420BC5B05AA6eeBDed3b663226cD82208`
- **TX:** `0x4fd7b0f43200f8a77cb5b8bbaac59753b716a159bfa8c6f4814edf07673ab8a5`
- **Routers whitelisted:** Uniswap V3 (`0xE592...1564`), Camelot (`0x1F72...9e18`)
- **Risk params:** 10 ETH max trade, 0.5 ETH daily loss cap, 10s cooldown
- **Scanner mode:** Paper (collecting data, will go live via `/golive arbitrum`)
- **Pre-deployment trades archived:** 25,218 paper trades → `paper_archived`

## Deployment Requirements

### Environment Variables (per chain)
```
CONTRACT_BASE=0x...       # FlashArbExecutor address on Base
CONTRACT_ARBITRUM=0x...   # FlashArbExecutor address on Arbitrum
CONTRACT_ZKSYNC=0x...     # FlashArbExecutor address on ZKsync Era
```

### Pre-Deployment Checklist
- [ ] Compile contract: `npx hardhat compile`
- [ ] Run contract tests: `npx hardhat test`
- [ ] Deploy to each chain with funded deployer wallet
- [ ] Verify contracts on block explorer
- [ ] Whitelist DEX routers on each deployment
- [ ] Set API key on each deployment
- [ ] Fund executor wallet with gas ETH on each chain
- [ ] Set env vars on VPS (`/home/ubuntu/.env`)
- [ ] Restart scanners: `pm2 restart all`

### After Deployment
- Brain quarantines will self-clear during review cycles as routes start succeeding
- Paper mode should remain active until first successful live trade is verified
- Monitor `route_accepted` and `paper_accepted` events for confirmation

## Contract Capabilities
- Uniswap V2, V3 (single + multi-hop), Balancer, Curve swap types
- Aave V3 flash loan integration
- Router whitelisting with self-call prevention
- Reentrancy protection
- API key auth with brute-force lockout
- Trade cooldowns, daily loss caps, withdrawal timelocks
