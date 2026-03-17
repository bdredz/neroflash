const BASIS_POINTS = 10_000n;
const Q96 = 2n ** 96n;
const Q192 = Q96 * Q96;

function applyLinearFee(amountIn: bigint, feeBps: number): bigint {
  return (amountIn * (BASIS_POINTS - BigInt(feeBps))) / BASIS_POINTS;
}

export function simulateV2Swap(
  reserve0: bigint,
  reserve1: bigint,
  amountIn: bigint,
  feeBps: number,
  zeroForOne: boolean
): bigint {
  if (amountIn <= 0n || reserve0 <= 0n || reserve1 <= 0n) {
    return 0n;
  }

  const reserveIn = zeroForOne ? reserve0 : reserve1;
  const reserveOut = zeroForOne ? reserve1 : reserve0;
  const amountInWithFee = amountIn * (BASIS_POINTS - BigInt(feeBps));
  const numerator = reserveOut * amountInWithFee;
  const denominator = reserveIn * BASIS_POINTS + amountInWithFee;

  if (denominator === 0n) {
    return 0n;
  }

  return numerator / denominator;
}

export function simulateV3Swap(
  sqrtPriceX96: bigint,
  liquidity: bigint,
  tick: number,
  amountIn: bigint,
  feeBps: number,
  zeroForOne: boolean
): bigint {
  if (amountIn <= 0n || sqrtPriceX96 <= 0n || liquidity <= 0n) {
    return 0n;
  }

  const amountInWithFee = applyLinearFee(amountIn, feeBps);
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  const rawAmountOut = zeroForOne
    ? (amountInWithFee * priceX192) / Q192
    : (amountInWithFee * Q192) / priceX192;
  const cappedAmountOut = getTickBoundedAmountOut(
    sqrtPriceX96,
    liquidity,
    zeroForOne
  );

  if (tick === 0) {
    return rawAmountOut < cappedAmountOut ? rawAmountOut : cappedAmountOut;
  }

  return rawAmountOut < cappedAmountOut ? rawAmountOut : cappedAmountOut;
}

function getTickBoundedAmountOut(
  sqrtPriceX96: bigint,
  liquidity: bigint,
  zeroForOne: boolean
): bigint {
  const maxOutput = zeroForOne
    ? (liquidity * sqrtPriceX96) / Q96
    : (liquidity * Q96) / sqrtPriceX96;

  return maxOutput > 0n ? maxOutput : 0n;
}
