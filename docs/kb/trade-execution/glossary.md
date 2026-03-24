# Trade Execution Glossary
Status: active
Owner: operator
Last Updated: 2026-03-23
Scope: Definitions of key terms used across the trade execution KB
Stage: cross-stage
Source of Truth: repo code | shared/src/types.ts

## Terms

**actualPnl**: Legacy field. In paper mode, always 0 (zero-trust enforced). In live mode, profit from on-chain event.

**simulatedExecutablePnl**: Paper-mode execution signal. Set when simulation passes. This is the paper equivalent of realized profit — but explicitly not realized.

**realizedPnl**: Live-mode net PnL after deducting realized gas and flash fees from on-chain profit.

**heuristicExpectedPnl**: Pre-quote estimate from price-based heuristic. Not executable.

**quotedExpectedPnl**: Estimate using native protocol quotes. Closer to executable truth but still pre-simulation.

**quoteProvenance**: Source of the quote: `heuristic` (price-based) or `native` (protocol-native quoter).

**route family**: Grouping of similar trade routes (e.g., WETH/USDC direct on Uniswap V3). V1 scope restricts to approved families only.

**paper mode**: Simulation-only execution. No on-chain transactions. All PnL is simulated.

**live mode**: Real on-chain execution. Gas and flash fees are realized. PnL is measured from actual events.

**submit gate**: Final gate before live transaction submission. Blocks if quote is stale, provenance is heuristic, or size exceeds contract cap.

**zero-trust**: No field is trusted at face value. Every metric must trace to its source (paper sim vs live chain event) and be filtered accordingly.
