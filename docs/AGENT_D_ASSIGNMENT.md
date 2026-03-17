# Agent D Assignment: Shared Module + Integration + Infrastructure

**Model:** Sonnet 4.6
**Branch:** `agent-d/integration`
**Workspace:** `shared/`, `infra/`, root config files
**Priority:** HIGH on Phase 1 — other agents depend on shared types and DB schema. SHIP FIRST.

## Read First
- `docs/SPEC.md` Sections 5, 6, 7

## Tasks

### D1: Shared Types (shared/src/types.ts) — SHIP FIRST
All TypeScript interfaces: ChainConfig, DexConfig, PoolState, SwapStep, ArbParams, Route, Trade, PairStatus, Pair, AgentDecision, DailySummary, PairKPIs, ChainKPIs, SystemKPIs, Anomaly, ChainAllocation, SystemState. See SPEC.md for field definitions. These must be comprehensive — Agents B and C should never define their own interfaces for shared data.

### D2: Database Module (shared/src/db.ts) — SHIP FIRST
SQLite with better-sqlite3. WAL mode for concurrent reads.
Schema: trades, pairs, agent_decisions, daily_summary, system_state tables (see SPEC.md Section 5).
Exports: initDatabase(), createSchema(), insertTrade(), insertPair(), updatePairStatus(), updatePairKPIs(), insertAgentDecision(), insertDailySummary(), getActivePairs(), getPairsByStatus(), getTradesSince(), getDailySummaries(), getSystemState(), setSystemState().
All queries parameterized (no SQL injection).

### D3: Constants (shared/src/constants.ts)
All chain configs, token addresses, DEX configs from SPEC.md Sections 2.4-2.6. Contract addresses from env with fallback empty string.

### D4: Shared Package
shared/package.json (better-sqlite3, dotenv), shared/tsconfig.json.
Root package.json with workspaces: ["shared", "scanner", "agent", "contracts"].

### D5: Environment Template (infra/.env.example)
All vars: DEPLOYER_PRIVATE_KEY, API_KEY_RAW, ALCHEMY_*_WS/HTTP (3 chains), BACKUP_RPC_* (3), CONTRACT_* (3), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, MIN_PROFIT_USD=0.50, MAX_FLASH_AMOUNT=50000, PAPER_TRADE_REPS=50, WIN_RATE_THRESHOLD=0.08, MIN_TVL_USD=50000, DB_PATH=./data/neroflash.db

### D6: PM2 Config (infra/pm2.config.js)
Apps: base-scanner, arbitrum-scanner, zksync-scanner, ops-agent. Each with max_memory_restart 500M (300M for agent), log rotation, error/out files in ./logs/.

### D7: .gitignore
node_modules/, dist/, .env, *.log, data/, deployments/, contracts/artifacts/, contracts/cache/

### D8: README.md
Project name, architecture diagram (text), quick start, links to SPEC.md and agent assignments.

## Deliverables
1. shared/src/types.ts (DAY 1 PRIORITY)
2. shared/src/db.ts (DAY 1 PRIORITY)
3. shared/src/constants.ts
4. shared/package.json + tsconfig.json
5. Root package.json with workspaces
6. infra/.env.example
7. infra/pm2.config.js
8. Root .gitignore + README.md

## Quality
- Types comprehensive (no gaps)
- DB uses WAL mode, parameterized queries
- PM2 has memory limits and log paths
- Constants use env fallbacks for contract addresses
