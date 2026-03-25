import assert from "node:assert/strict";
import test from "node:test";
import type { Route } from "neroflash-shared";
import {
  selectSpotCheckCandidates,
} from "./pre-ladder-admission";
import type { RejectedDirectCandidate } from "../core/route-finder";

function createRouteForQuote(pairKey: string): Route {
  return {
    type: "direct",
    source: "onchain_direct",
    steps: [
      {
        dexType: 1,
        router: "0xrouter1",
        tokenIn: "0xweth",
        tokenOut: "0xusdc",
        fee: 3000,
        amountOutMin: 100n,
        extraData: "0x",
      },
      {
        dexType: 1,
        router: "0xrouter2",
        tokenIn: "0xusdc",
        tokenOut: "0xweth",
        fee: 3000,
        amountOutMin: 99n,
        extraData: "0x",
      },
    ],
    inputToken: "0xweth",
    inputAmount: 100n,
    expectedOutput: 99n,
    expectedProfit: 0n,
    pairKey,
    poolAddresses: ["0xpool1", "0xpool2"],
    tokenPath: ["0xweth", "0xusdc", "0xweth"],
    pairId: 1,
    quoteProvenance: "heuristic",
  };
}

function createCandidate(
  pairKey: string,
  secondOutputWei: bigint,
  rejectionReason: RejectedDirectCandidate["rejectionReason"],
  withRoute = true
): RejectedDirectCandidate {
  return {
    chain: "base",
    pairKey,
    entryPoolAddress: "0xpool1",
    exitPoolAddress: "0xpool2",
    entryDex: "Uniswap V3 (Base)",
    exitDex: "Uniswap V3 (Base)",
    entryPoolFeeBps: 30,
    exitPoolFeeBps: 30,
    flashAmountWei: 100n,
    bridgeToken: "0xusdc",
    firstOutputWei: 100n,
    secondOutputWei,
    rejectionReason,
    routeForQuote: withRoute ? createRouteForQuote(pairKey) : undefined,
  };
}

test("selectSpotCheckCandidates keeps only comparable near-zero rejects", () => {
  const selected = selectSpotCheckCandidates([
    createCandidate("b", 95n, "second_output_lte_input"),
    createCandidate("a", 99n, "second_output_lte_input"),
    createCandidate("c", 0n, "first_output_zero", false),
    createCandidate("d", 100n, "invalid_pool_combo", false),
    createCandidate("e", 90n, "second_output_lte_input"),
  ], 2);

  assert.equal(selected.length, 2);
  assert.deepEqual(selected.map(candidate => candidate.pairKey), ["a", "b"]);
});
