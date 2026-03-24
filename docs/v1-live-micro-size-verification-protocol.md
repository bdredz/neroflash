# V1 Live Micro-Size Verification Protocol

> Zero-Trust Trade Execution Spec — Node 8.2
> Created: 2026-03-23

## Purpose

This document records the go-live restrictions and milestone close criteria for the V1 zero-trust trade execution pipeline. No live execution may begin until the Paper-Truth Acceptance Gate (Node 8.1) passes, and all restrictions below are enforced.

## Go-Live Restrictions

All restrictions are enforced in code via the final submit gate (`route-processor.ts` → `handleLiveRoute`).

### 1. One chain at a time
- Start with **Base** (lower gas, simpler DEX landscape)
- Do not enable Arbitrum until Base achieves 7-day milestone
- Chain selection via `SCANNER_LIVE_CHAINS` env var (comma-separated)

### 2. Tiny notional only
- V1 size ladder: `$500, $1000, $1500, $2500` (Base) / `$500, $1000, $2000, $3000` (Arbitrum)
- Start with **$500 band only** — escalate only after positive realized net at lower band
- Max flash amount enforced by on-chain `maxTradeAmount()` contract read (`contract-limits.ts`)

### 3. Approved cohort only
- V1 scope lock: **direct WETH↔USDC only** on approved chains
- Enforced by `isV1ApprovedRoute()` in both guardrail rejections and submit gate
- No triangular, no long-tail tokens, no unapproved DEX families

### 4. Quarantine active
- Route-family quarantine evaluator runs pre-submit (`v1-quarantine.ts`)
- Thresholds: sim pass rate <5%, realized EV <-$2, stale reject >50%, unknown reverts >30%
- Quarantined families are blocked from live submission

### 5. Realized reconciliation active
- Every live trade computes `gasCostRealized`, `flashFeeRealized`, `realizedPnl` from transaction receipt
- `realizedPnl = actualProfit - gasCostRealized - flashFeeRealized`
- All values persisted to trades DB for analysis
- No trade recorded without realized reconciliation data

## Milestone Close Criteria

The V1 zero-trust milestone is complete when ALL of the following hold for a continuous 7-day window:

### 1. 7-day rolling realized net positive
```sql
SELECT SUM(COALESCE(realized_pnl, actual_pnl)) as net
FROM trades
WHERE status = 'success'
  AND timestamp > unixepoch() - 7 * 86400;
-- net > 0
```

### 2. Route family not quarantined
- The primary route family (direct WETH↔USDC) must not be in quarantine state
- Quarantine evaluator returns `approved` for the active cohort

### 3. Realized PnL source is execution truth only
- All live trades have `quote_provenance = 'native'`
- All live trades have `realized_pnl IS NOT NULL`
- Zero live trades sourced from heuristic quotes
```sql
SELECT COUNT(*) FROM trades
WHERE status IN ('success', 'reverted')
  AND (quote_provenance != 'native' OR realized_pnl IS NULL)
  AND timestamp > unixepoch() - 7 * 86400;
-- count = 0
```

### 4. Evidence supports path to $50/day on realized net
- Extrapolate from 7-day average: `avg_daily_realized_net * scaling_factor ≥ $50`
- Scaling factors: band escalation (higher notionals), multi-chain (add Arbitrum), frequency (more opportunities)
- This is a judgment call by the operator, informed by data

## Verification Procedure

1. Run acceptance gate: `evaluateAcceptanceGate()` from `scanner/src/core/v1-acceptance-gate.ts`
2. Confirm all 5 criteria pass
3. Enable live mode for one chain: set `SCANNER_MODE=live` and `SCANNER_LIVE_CHAINS=base`
4. Monitor for 24h: check trades DB for realized_pnl, quarantine status, rejection rates
5. After 7 days: run milestone close queries above
6. If all pass: escalate to next size band or add Arbitrum
7. If any fail: investigate, fix root cause, restart 7-day window

## Key Files

| File | Purpose |
|------|---------|
| `scanner/src/core/v1-acceptance-gate.ts` | Paper-truth acceptance gate (Node 8.1) |
| `scanner/src/core/v1-quarantine.ts` | Route-family quarantine evaluator |
| `scanner/src/core/size-ladder.ts` | Laddered sizing with native quotes |
| `scanner/src/execution/native-quoter.ts` | Protocol-native on-chain quotes |
| `scanner/src/execution/contract-limits.ts` | On-chain max trade amount reads |
| `scanner/src/execution/error-decoder.ts` | ABI-aware revert reason decoder |
| `scanner/src/execution/tx-builder.ts` | Zero-trust tx construction |
| `scanner/src/runtime/route-processor.ts` | Full pipeline with submit gate |
| `shared/src/v1-scope.ts` | V1 scope lock definitions |
