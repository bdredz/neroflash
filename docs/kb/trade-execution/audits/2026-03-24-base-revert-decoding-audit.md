# Base Revert Decoding Audit — 2026-03-24

> Node A4: Fix Base revert decoding.
> Status: **COMPLETED**

## Bug

`error-decoder.ts:80` regex matched `data:   0x1cc22fc2...` inside viem's "Raw Call Arguments" block, extracting the `execute()` function selector as if it were revert reason data.

**Impact**: 100% of Base reverts (3,703 trades) classified as `UnknownSelector: 0x1cc22fc2` instead of actual revert reason.

## Fix

Stripped "Raw Call Arguments" blocks from error message before regex extraction:

```typescript
const cleanedMessage = message.replace(
  /Raw Call Arguments:[\s\S]*?(?=\n\n|Details:|Version:|$)/gi, ''
);
```

This ensures the regex only matches revert data from `Details:` or `execution reverted:` sections — never from call argument dumps.

## After Fix

Base errors now correctly fall through to string-based classification:
- `ExecutionReverted` (from "execution reverted" in Details section)
- Or decoded via ABI if `error.data` is available

## Test Coverage

Repo-valid verification path:

1. `npm run build`
2. `node --test scanner/src/execution/error-decoder.test.ts`

`scanner/src/execution/error-decoder.test.ts` — 6 tests:

| Test | Assertion |
|---|---|
| Arbitrum-style "Too little received" | Not misparsed as `UnknownSelector` |
| Base-style Raw Call Arguments | `0x1cc22fc2` NOT extracted as revert selector |
| `error.data` field extraction | Direct data field takes priority |
| Details section extraction | Falls through to string parser |
| Plain error string | Graceful `Unknown` |
| `null`/`undefined` | Graceful `Unknown` |

Result: **all 6 pass** on the local worktree.

### Test Harness Note

The test file now loads the built decoder module from `dist/` during `test.before()`. That is the repo-valid path for this workspace because `scanner` compiles as CommonJS while the source test file is executed by Node in ESM reparsing mode.

## Deployed Runtime Note

Commit `e590f9d` is deployed, but the fresh post-restart Base runtime has not yet produced a new paper simulation revert from restarted PID `112258`.

The last Base `UnknownSelector` DB rows at `2026-03-24 18:14:31` were emitted by pre-restart PID `104072`, so they are not admissible as post-patch live validation. A4 remains code-verified and test-verified, while fresh live-runtime validation remains pending the next Base simulation revert after restart.

## Files Changed

- `scanner/src/execution/error-decoder.ts:77-84` — Regex now excludes Raw Call Arguments
- `scanner/src/execution/error-decoder.test.ts` — 6-test harness updated to use a repo-valid module load path
