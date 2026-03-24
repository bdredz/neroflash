# Base + Arbitrum Quoter Config Audit — 2026-03-24

> Node A3 audit of active paper-flow router families against current config, runtime ABI mapping, and deployed-runtime visibility.
> Status: **ACTIVE FAMILIES VERIFIED / LIVE QUOTER PATH NOT YET EXERCISED**

## Code Truth

Runtime mapping is defined by:
- `shared/src/constants.ts`
- `scanner/src/execution/native-quoter.ts`

`native-quoter.ts` resolves quoter family as:
- `v3` / `slipstream` -> `univ3`
- `camelot` -> `algebra`

## Configured Families

| Chain | Router | DEX family | DEX type | Quoter family | Quoter | Status |
|---|---|---|---|---|---|---|
| base | `0x2626664c2603336E57B271c5C0b26F421741e481` | Uniswap V3 (Base) | `v3` | `univ3` | `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a` | VERIFIED |
| base | `0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43` | Aerodrome Slipstream | `slipstream` | `univ3` | `0x254cF9E1E6e233aa1AC962CB9B05b2cfeAaE15b0` | CONFIG VERIFIED / NOT OBSERVED |
| arbitrum | `0xE592427A0AEce92De3Edee1F18E0157C05861564` | Uniswap V3 (Arbitrum) | `v3` | `univ3` | `0x61fFE014bA17989E743c5F6cB21bF9697530B21e` | VERIFIED |
| arbitrum | `0x1F721E2E82F6676FCE4eA07A5958cF098D339e18` | Camelot V3 | `camelot` | `algebra` | `0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E` | CONFIG VERIFIED / NOT OBSERVED |

## Active Paper-Flow Verification

Primary local evidence:
- `data/trades/2026-03-24.jsonl`
- `data/trades/2026-03-23.jsonl`

Supporting pair-family resolution:
- `docs/archive/db-exports/2026-03-20/pairs.csv`

| Chain | Observed local cohort | Observed route family | Router/quoter verdict |
|---|---|---|---|
| arbitrum | `67` trades on `2026-03-24`; `29,002` trades on `2026-03-23` | `direct / onchain_direct` -> Uniswap V3 (Arbitrum) | **VERIFIED ACTIVE** |
| base | `14,079` trades on `2026-03-23`; `0` trades in latest `2026-03-24` export | `direct / onchain_direct` -> Uniswap V3 (Base) | **VERIFIED ACTIVE (PRIOR LOCAL COHORT)** |
| arbitrum Camelot | `0` observed trades | not observed | **NOT OBSERVED** |
| base Slipstream | `0` observed trades | not observed | **NOT OBSERVED** |

## Camelot Fix

Previous wrong value:
- `0xB27308f9F90D607463bb33eA1BeBb41C27CE5AB6`
- This is a Uniswap V3 QuoterV1 address pattern, not Camelot Algebra

Current local config:
- `0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E`
- ABI family in runtime: `camelot -> algebra`

Verdict:
- **Camelot config is reconciled in code**
- **Camelot is not yet observed in local paper-flow exports**
- Therefore Camelot is **config-verified but not flow-verified**

## Integrity Assessment

| Check | Result | Notes |
|---|---|---|
| Active Arbitrum family verified against runtime mapping | PASS | UniV3 router + UniV3 QuoterV2 |
| Active Base family verified against runtime mapping | PASS | UniV3 router + UniV3 QuoterV2 |
| Camelot router family mapped to Algebra ABI | PASS | Correct in current local config |
| Camelot observed in local paper flow | NO | No observed local trades |
| Aerodrome Slipstream mapped to UniV3 quoter family | PASS | Correct runtime mapping |
| Aerodrome observed in local paper flow | NO | No observed local trades |

## Structural Note

The heuristic flash amount remains much larger than the ladder bands. That is a market/evidence question, not a quoter-config mismatch. A2 runtime evidence is still required to distinguish:
- negative native economics
- quote exceptions
- stale/block drift invalidation

## Deployed Runtime Note

Fresh post-restart live runtime on commit `e590f9d` is not reaching native quoting:
- Base: `directCandidatePairs=1`, `directProfitable=0`, `totalRoutes=0`
- Arbitrum: `directCandidatePairs=3`, `directProfitable=0`, `totalRoutes=0`

This means the active quoter mappings remain config-verified, but the live deployed runtime has not exercised the native-quoter path after restart. That is an A2 evidence halt, not an A3 config mismatch.
