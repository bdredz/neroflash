# Zero-Trust E2E Trade Execution Plan

> Controlling execution plan for Stage 1 zero-trust paper mode.
> STRICT_MODE: ELITE_SURGICAL

## Success Anchor

- Truthful quotes
- Truthful failure reasons
- Truthful realized PnL
- Tiny approved route families
- Positive realized net
- No synthetic paper truth contamination
- Full visibility into why native quote provenance remains at 0%

## Execution Nodes

### Node A1: Remove paper actualPnl contamination [COMPLETED]
- Paper mode: actualPnl = 0 always (WRITE PATH VERIFIED)
- Audit downstream consumers still reading actualPnl
- Replace with simulatedExecutablePnl for paper, realizedPnl for live
- Regression tests

### Node A2: Instrument size ladder at info level [HALT]
- Per-band logging: chain, route family, DEX, band USD, quote result, output, profit, reason
- Deployed code now includes: routeType, routeSource, routeFamily, routerAddresses, quoteAttempted
- Live post-restart runtime sees active pairs, but `directProfitable=0` and `totalRoutes=0` on Base + Arbitrum
- Fresh runtime band-event evidence is still required before A5

### Node A3: Verify active quoter config (Base + Arbitrum) [COMPLETED]
- Router address, DEX type, quoter family, quoter address, ABI match
- Prioritize Camelot/Algebra on Arbitrum, Base misparse family

### Node A4: Fix Base revert decoding [COMPLETED]
- Decode actual Base sim failures
- Prevent execute() selector misparse
- Test coverage

### Node A4.5: Diagnose pre-ladder route admission [COMPLETED]
- Added `pre_ladder_direct_rejected` and `pre_ladder_native_audit`
- Fresh live runtime shows both Base and Arbitrum direct candidates are rejected on `secondOutput <= flashAmount`
- Bounded paper-only native spot checks confirm the same negative sign on sampled near-zero rejects
- Classification: `TRUE_NO_EDGE_PRE_LADDER`

### Node A5: Build Stage 1 funnel truth report [PENDING / BLOCKED]
- Continuous funnel counts from candidate → native → sim → result

## Halt Conditions

- DEX interface ambiguity
- ABI drift
- Cannot distinguish quote failure from negative economics
- Unresolved Base revert decoding
- Downstream consumer cannot be safely migrated off paper actualPnl
- No profitable routes reaching the ladder in live post-restart runtime
