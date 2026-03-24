# Metric Definitions
Status: active
Owner: operator
Last Updated: 2026-03-23
Scope: Authoritative definitions of PnL fields and their zero-trust usage rules
Stage: cross-stage
Source of Truth: repo code | shared/src/types.ts | shared/src/db.ts

## PnL Fields

### heuristicExpectedPnl
- **Source**: Price-based calculation before quoting
- **Mode**: Paper and live
- **Trust level**: Low — no protocol validation
- **Usage**: Initial opportunity detection only. Never use for decisions.

### quotedExpectedPnl
- **Source**: Native protocol quote (Uniswap quoter, Camelot quoter, etc.)
- **Mode**: Paper and live (when quoteProvenance = 'native')
- **Trust level**: Medium — protocol-validated but pre-simulation
- **Usage**: Size laddering input. Not a realized metric.

### simulatedExecutablePnl
- **Source**: Exact-calldata simulation result
- **Mode**: Paper only (set when simulation passes)
- **Trust level**: High for paper — closest to executable truth without live execution
- **Usage**: Paper execution signal. Use this for paper performance analysis.

### actualPnl
- **Source**: Paper = always 0. Live = profit from on-chain ArbitrageExecuted event.
- **Mode**: Both (but semantics differ)
- **Trust level**: Paper = none (zeroed). Live = high (on-chain event).
- **Usage**: Legacy field. For live realized metrics, prefer `realizedPnl`. For paper signal, use `simulatedExecutablePnl`.
- **RULE**: Paper `actualPnl` must NEVER represent realized truth. Any nonzero paper `actualPnl` is a regression.

### realizedPnl
- **Source**: `actualPnl - gasCostRealized - flashFeeRealized` (live execution only)
- **Mode**: Live only
- **Trust level**: Highest — fully reconciled on-chain
- **Usage**: The ground truth for live profitability. Use for all realized metrics, dashboards, and stage gate decisions.

## Quote Metadata Fields

### quoteProvenance
- `heuristic`: Price-based estimate. Cannot be used for live tx build.
- `native`: Protocol quoter result. Required for live tx build.

### quoteAgeMs
- Milliseconds since quote was obtained. Stale quotes are rejected by the submit gate.

### quoteBlock
- Block number when the native quote was obtained. Used for block-drift checks.

## Zero-Trust Rules
1. No paper metric may appear in any realized/live aggregation
2. All monetary aggregations must filter by `status IN ('success', 'reverted', 'failed')` for live truth
3. Brain training on `actualPnl` receives 0 for paper trades (no synthetic signal)
4. The `realized_pnl_24h` aggregation in fingerprint stats must filter `final_action = 'accept_live'`
5. Any violation of rules 1-4 is a CRITICAL regression
