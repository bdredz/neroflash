# Arbitrum Native Quote Audit — 2026-03-24

> Zero-trust audit of the native quote path for the 67+12 paper trade cohort.
> Verdict: **Native quoter is called but produces no positive bands. Routes remain heuristic.**

## Native Quote Path Status

| Check | Result | Evidence |
|---|---|---|
| `evaluateSizeLadder()` reachable | YES | route-processor.ts:163, after brain approval |
| `quoteRoute()` called per band | YES (inferred) | size-ladder.ts:47, loops through V1_SIZE_LADDER_USD |
| Any native quotes obtained | **UNKNOWN** | No info-level logging; debug-level invisible |
| Any positive net bands | **NO** | DB: selected_size_band_usd = NULL (all 79) |
| Any routes upgraded to native | **NO** | DB: quote_provenance = 'heuristic' (all 79) |
| Quote age gate ever tested | **NO** | Gate only fires when provenance = 'native' |
| Block drift gate ever tested | **NO** | Same — never reached |

## The 67 Arbitrum Trade Cohort

| Field | Value | Source |
|---|---|---|
| Chain | arbitrum | DB |
| Count | 67 | DB |
| Time window | 2026-03-24 03:12:20 – 03:13:52 UTC | DB |
| Flash amount | 10 ETH (10000000000000000000 wei) | DB: flash_amount |
| Expected PnL range | $2.65 – $17.75 | DB: expected_pnl |
| Flash fee | $10.68 | DB: flash_fee (5bps of 10 ETH) |
| Gas cost | ~$0.013 | DB: gas_cost |
| Status | ALL paper_reverted | DB: status |
| Revert reason | `Error(Too little received)` | DB: revert_reason_text |
| Quote provenance | ALL heuristic | DB: quote_provenance |
| Selected size band | ALL NULL | DB: selected_size_band_usd |
| actualPnl | ALL 0 | DB: actual_pnl (zero-trust clean) |

## The 12 Base Trade Cohort

| Field | Value | Source |
|---|---|---|
| Chain | base | DB |
| Count | 12 | DB |
| Time window | 2026-03-24 04:50:33 – 04:51:33 UTC | DB |
| Flash amount | 10 ETH | DB: flash_amount |
| Expected PnL range | $0.76 – $7.08 | DB: expected_pnl |
| Status | ALL paper_reverted | DB: status |
| Revert reason | `UnknownSelector: 0x1cc22fc2` | DB: revert_reason_text |
| Quote provenance | ALL heuristic | DB: quote_provenance |
| Selected size band | ALL NULL | DB: selected_size_band_usd |

## Error Decoder Misparse (Base)

The `0x1cc22fc2` selector is the FlashArbExecutor's `execute()` function — NOT a revert reason.

**Root cause**: error-decoder.ts:80 regex:
```
/(?:data|revert|execution reverted)[:\s]*["']?(0x[0-9a-fA-F]{8,})["']?/i
```

This matches `data:   0x1cc22fc2...` in viem's "Raw Call Arguments" section of the error message, extracting the **call data** as if it were revert data. On Arbitrum, viem provides richer error info with the actual revert reason (`Error(Too little received)`), but on Base the error only contains the raw call dump.

**Impact**: Base revert reasons are misclassified. The actual Base reverts are likely the same as Arbitrum (`Error(Too little received)` or `SwapStepFailed/Slippage exceeded`) but we can't see them due to the misparse.

**Fix**: The regex should exclude matches that appear after "Raw Call Arguments" in the error message, or prefer error-specific data fields over message scraping.

## Native Quoter Call Analysis

### What the code does (size-ladder.ts:40-70)

For each band in `[500, 1000, 2000, 3000]` USD:
1. Convert USD → wei: `parseEther((sizeUsd / ethPrice).toFixed(6))`
2. Check against contract max: skip if `sizeWei > effectiveMaxWei`
3. Call `quoteRoute(chain, { steps, inputAmount: sizeWei })`
4. Calculate: `grossProfitWei = finalOutput > sizeWei ? finalOutput - sizeWei : 0n`
5. Calculate: `netProfitEstimateUsd = grossProfitUsd - flashFeeUsd - gasCostUsd`
6. If any band has net > 0 → return best band
7. If all bands negative or threw → return null

### Why no positive bands

At $500 band (0.23 ETH at $2,135):
- Flash fee: $0.025 (5bps)
- Gas cost: ~$0.013
- Total cost floor: ~$0.04
- Required edge: >$0.04 on a $500 swap (>0.008%)

At $3000 band (1.4 ETH):
- Flash fee: $0.15
- Gas cost: ~$0.013
- Total cost floor: ~$0.16
- Required edge: >$0.16 on a $3000 swap (>0.005%)

The heuristic estimates $2.65–$17.75 profit at 10 ETH (0.012%–0.083% edge). At smaller sizes, this edge scales down proportionally. If the native quoter returns less favorable prices than the heuristic (due to tick boundaries, concentrated liquidity, or stale reserve snapshots), the edge disappears entirely.

### Possible failure modes

| Mode | Likelihood | How to confirm |
|---|---|---|
| `quoteRoute()` returns less output than heuristic estimate → negative net | **HIGH** | Add per-band logging with quote amounts |
| `quoteRoute()` throws (RPC error, quoter contract issue) | MEDIUM | Add error logging in size-ladder.ts catch block |
| Contract cap blocks all bands | LOW | Check effectiveMaxWei vs band sizes |
| Quoter address misconfigured | LOW-MEDIUM | Verify Camelot quoter `0xB27308f9F90D607463bb33eA1BeBb41C27CE5AB6` (looks like Uniswap V3 Quoter V1 from mainnet — potentially wrong for Camelot/Algebra on Arbitrum) |

## Recommendations

1. **Add info-level logging to size-ladder.ts** — log each band attempt, quote result, and net profit calculation
2. **Fix error-decoder.ts regex** — exclude "Raw Call Arguments" section from revert data extraction
3. **Verify Camelot quoter address** — `0xB27308f9F90D607463bb33eA1BeBb41C27CE5AB6` needs on-chain verification
