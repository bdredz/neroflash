# Chain Configuration Reference

> Per-chain details for all supported L2 networks.
> Updated: 2026-03-22

---

## Base (Chain ID: 8453)

| Property | Value |
|----------|-------|
| Transport | WebSocket (`supportsSubscriptions: true`) |
| RPC | Alchemy WS (`ALCHEMY_BASE_WS`) |
| Block time | ~2s |
| Price feed | Chainlink ETH/USD, ~20 min heartbeat |
| Price staleness | 1,800,000ms (30 min) |
| Scanner pools | 8 |
| Contract address | `0xD1F1D2882a7022429845019f04441E9E628D989B` — **DEPLOYED 2026-03-22** |

### DEXes
| DEX | Router | Factory | Fee |
|-----|--------|---------|-----|
| Uniswap V3 | 0x2626...cf77 | 0x33128...B6D9 | Variable |
| Aerodrome | 0xcF77...2B98 | 0x420D...0e45 | 30 bps |

---

## Arbitrum (Chain ID: 42161)

| Property | Value |
|----------|-------|
| Transport | WebSocket (`supportsSubscriptions: true`) |
| RPC | Alchemy WS (`ALCHEMY_ARBITRUM_WS`) |
| Block time | ~0.25s |
| Price feed | Chainlink ETH/USD, ~27 min heartbeat |
| Price staleness | 1,800,000ms (30 min) |
| Scanner pools | 12 |
| Contract address | **NOT DEPLOYED** — `CONTRACT_ARBITRUM` env var unset |

### DEXes
| DEX | Router | Factory | Fee |
|-----|--------|---------|-----|
| Uniswap V3 | 0xE592...36a4 | 0x1F98...2e8F | Variable |
| Camelot | 0xc873...0E89 | 0x6EcC...CdcB | 30 bps |

---

## ZKsync Era (Chain ID: 324)

| Property | Value |
|----------|-------|
| Transport | HTTP polling (`supportsSubscriptions: false`) |
| RPC | Alchemy HTTP (`ALCHEMY_ZKSYNC_HTTP`) with fallback to `https://mainnet.era.zksync.io` |
| Block time | 1,500ms |
| Price feed | Chainlink ETH/USD, **86,400s (24 hour) heartbeat** |
| Price staleness | 90,000,000ms (25 hours) |
| Scanner pools | 23 |
| Contract address | **NOT DEPLOYED** — `CONTRACT_ZKSYNC` env var unset |

### DEXes
| DEX | Router | Factory | Fee | Notes |
|-----|--------|---------|-----|-------|
| SyncSwap | 0x2da10A1e...0ACa7Cb | 0xf2DAd89f...0ACa7Cb | 30 bps | Uses `Sync(uint256, uint256)` — NOT standard V2 signature. Factory does NOT support `getPair()` |
| PancakeSwap V2 | 0x5aEaF288...d02913 | 0xd03D8D56...d5619d | 25 bps | Very low volume |
| Mute.io | 0x8B791913...5F5964 | 0x40be1cBa...60627D | 30 bps | Standard V2 interface |
| SpaceFi | 0xbE7D1FD1...0ACa7Cb | 0x0700fb51...06d1d | 30 bps | Standard V2 interface |

### ZKsync-Specific Notes
- **No `eth_subscribe`**: ZKsync Era does not support WebSocket subscriptions. Pool monitor uses HTTP polling.
- **24h Chainlink heartbeat**: Price feed updates infrequently. `priceMaxAgeMs` is set to 25h to avoid false stale-price rejections.
- **SyncSwap dominates**: ~99% of DEX volume. PancakeSwap V2 and SpaceFi have minimal activity.
- **SyncSwap pool discovery**: Factory doesn't support `getPair(tokenA, tokenB)`. Pools were discovered via `PoolCreated` event scanning and hardcoded in `scripts/seed-zksync-pairs.ts`.

---

## Adding a New Chain

1. Add chain config to `shared/src/constants.ts` and `scanner/src/config/chains.ts`
2. Add DEX configs to `scanner/src/config/dexes.ts`
3. Set RPC env vars in `.env` and VPS
4. Create seeding script in `scripts/`
5. Add PM2 process in `infra/ecosystem.config.js`
6. Deploy contract and set `CONTRACT_{CHAIN}` env var
