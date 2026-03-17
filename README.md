# NeroFlash

Multi-chain flash loan arbitrage system. Detects and exploits price discrepancies across DEXs on Ethereum L2 networks (Base, Arbitrum, ZKsync Era) using Aave V3 flash loans. Zero capital at risk per trade.

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                   HUMAN (Telegram)                     │
│              Approvals · Alerts · Kill Switch          │
└──────────────────────┬─────────────────────────────────┘
                       │
┌──────────────────────▼─────────────────────────────────┐
│               OPERATIONS AGENT (agent/)                 │
│  KPI Engine · Pair Lifecycle · Parameter Optimizer       │
│  Discovery Pipeline · Anomaly Detection                  │
└──────────────────────┬─────────────────────────────────┘
                       │
┌──────────────────────▼─────────────────────────────────┐
│              SCANNER BOT (scanner/)                      │
│  Pool Monitor · Price Registry · Route Finder            │
│  Swap Simulator · TX Builder · TX Submitter              │
│  [One instance per chain]                                │
└──────────────────────┬─────────────────────────────────┘
                       │
┌──────────────────────▼─────────────────────────────────┐
│          SMART CONTRACT (contracts/)                     │
│  FlashArbExecutor.sol                                    │
│  [Deployed on Base · Arbitrum · ZKsync Era]              │
│  Aave V3 Flash Loans · Multi-DEX Swaps                   │
└──────────────────────────────────────────────────────────┘
```

## Quick Start

```bash
npm install
cp infra/.env.example .env
# Edit .env with your keys

# Deploy contracts
cd contracts && npx hardhat compile
npx hardhat run deploy/deploy.ts --network base

# Paper trade first
cd .. && npm run paper:base

# Go live
npm run start:base

# Full production
npm run pm2:start
```

## Docs
- [Full Spec](docs/SPEC.md)
- [Agent A: Contracts](docs/AGENT_A_ASSIGNMENT.md)
- [Agent B: Scanner](docs/AGENT_B_ASSIGNMENT.md)
- [Agent C: Ops Agent](docs/AGENT_C_ASSIGNMENT.md)
- [Agent D: Integration](docs/AGENT_D_ASSIGNMENT.md)

## License
Proprietary — Nero AI Consulting LLC
