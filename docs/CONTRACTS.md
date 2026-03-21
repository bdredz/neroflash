# Smart Contract Status

> Deployment state and requirements for the FlashArbExecutor contract.
> Updated: 2026-03-20

---

## Current State: NOT DEPLOYED

The arbitrage smart contract (`FlashArbExecutor`) has **not been deployed** to any chain. This is the single biggest blocker preventing live trading.

### Impact

Without deployed contracts:
- Every profitable route is rejected with `tx_build_failed: "Missing contractAddress for {chain}"`
- 25,300+ route rejections logged across Base and Arbitrum (2026-03-18 to 2026-03-20)
- Brain quarantines accumulate (3,578 total) because every route outcome is a failure
- Paper trade simulation cannot execute on-chain `eth_call` — only estimates are logged

### What's Working Despite This

The scanners correctly:
1. Detect real reserve changes via pool Sync events
2. Calculate profitable arbitrage opportunities (some showing $30-400+ gross profit)
3. Run brain evaluation (fingerprint, score, confidence)
4. Attempt tx build — correctly fail when contract address is empty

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
