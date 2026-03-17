import assert from "node:assert/strict";
import test from "node:test";
import { simulateV2Swap, simulateV3Swap } from "./swap-simulator";

test("simulateV2Swap matches constant product math", () => {
  const reserve0 = 1_000_000n;
  const reserve1 = 2_000_000n;
  const amountIn = 10_000n;
  const expected =
    (reserve1 * (amountIn * 9_970n)) /
    (reserve0 * 10_000n + amountIn * 9_970n);

  assert.equal(simulateV2Swap(reserve0, reserve1, amountIn, 30, true), expected);
});

test("simulateV2Swap returns zero on empty liquidity", () => {
  assert.equal(simulateV2Swap(0n, 10n, 1n, 30, true), 0n);
  assert.equal(simulateV2Swap(10n, 0n, 1n, 30, false), 0n);
  assert.equal(simulateV2Swap(10n, 10n, 0n, 30, true), 0n);
});

test("simulateV3Swap returns fee-adjusted output at price 1", () => {
  const sqrtPriceX96 = 2n ** 96n;
  const liquidity = 1_000_000_000_000_000_000n;
  const amountIn = 1_000n;

  assert.equal(simulateV3Swap(sqrtPriceX96, liquidity, 0, amountIn, 30, true), 997n);
  assert.equal(simulateV3Swap(sqrtPriceX96, liquidity, 0, amountIn, 30, false), 997n);
});

test("simulateV3Swap caps output by current tick liquidity", () => {
  const sqrtPriceX96 = 2n ** 96n;
  const liquidity = 100n;
  const amountIn = 1_000_000n;

  assert.equal(simulateV3Swap(sqrtPriceX96, liquidity, 1, amountIn, 30, true), 100n);
});
