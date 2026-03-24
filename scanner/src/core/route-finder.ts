import { getDb, type PoolState, type Route, type SwapStep, isV1ApprovedBridgeToken } from "neroflash-shared";
import { getChainConfig } from "../config/chains";
import { getDexConfigByName } from "../config/dexes";
import { PriceRegistry } from "./price-registry";
import { simulateV2Swap, simulateV3Swap } from "./swap-simulator";

const TRIANGLE_EARLY_EXIT_BPS = 9_900n;
const BASIS_POINTS = 10_000n;

export interface RouteScanStats {
  poolsScanned: number;
  directCandidatePairs: number;
  directProfitable: number;
  triangularFirstLegs: number;
  triangularProfitable: number;
  v1FilteredNonApproved: number;
}

export interface RouteScanResult {
  routes: Route[];
  stats: RouteScanStats;
}

export function findRoutes(
  registry: PriceRegistry,
  chain: string,
  flashAmount: bigint
): RouteScanResult {
  const weth = getChainConfig(chain).weth.toLowerCase();
  const pools = registry.getAllPools(chain);

  const directResult = findDirectRoutes(registry, chain, weth, flashAmount);

  // V1 scope lock: filter to approved bridge tokens only (WETH/USDC direct)
  // Triangular routes are skipped entirely during V1.
  const v1Routes: Route[] = [];
  let v1FilteredNonApproved = 0;
  for (const route of directResult.routes) {
    const bridgeToken = route.tokenPath[1];
    if (isV1ApprovedBridgeToken(chain, bridgeToken)) {
      v1Routes.push(route);
    } else {
      v1FilteredNonApproved++;
    }
  }

  const routes = v1Routes.sort(
    (left, right) => Number(right.expectedProfit - left.expectedProfit)
  );

  return {
    routes,
    stats: {
      poolsScanned: pools.length,
      directCandidatePairs: directResult.candidatePairs,
      directProfitable: directResult.routes.length,
      triangularFirstLegs: 0,
      triangularProfitable: 0,
      v1FilteredNonApproved
    }
  };
}

function findDirectRoutes(
  registry: PriceRegistry,
  chain: string,
  weth: string,
  flashAmount: bigint
): { routes: Route[]; candidatePairs: number } {
  const routes: Route[] = [];
  const candidates = registry
    .getAllPools(chain)
    .filter((pool) => includesToken(pool, weth));
  const pairKeys = new Set<string>(
    candidates.map((pool) => getPairKey(pool.token0, pool.token1))
  );

  for (const pairKey of pairKeys) {
    const [token0, token1] = pairKey.split(":");
    const pairPools = registry.getAllPoolsForPair(chain, token0, token1);

    for (let i = 0; i < pairPools.length; i += 1) {
      for (let j = 0; j < pairPools.length; j += 1) {
        if (i === j) {
          continue;
        }

        const route = buildDirectRoute(pairPools[i], pairPools[j], weth, flashAmount);
        if (route) {
          routes.push(route);
        }
      }
    }
  }

  return { routes, candidatePairs: pairKeys.size };
}

function buildDirectRoute(
  entryPool: PoolState,
  exitPool: PoolState,
  weth: string,
  flashAmount: bigint
): Route | undefined {
  const bridgeToken = getOtherToken(entryPool, weth);

  if (!bridgeToken || !includesToken(exitPool, bridgeToken) || !includesToken(exitPool, weth)) {
    return undefined;
  }

  const firstOutput = simulatePoolSwap(entryPool, flashAmount, weth);
  if (firstOutput === 0n) {
    return undefined;
  }

  const secondOutput = simulatePoolSwap(exitPool, firstOutput, bridgeToken);
  if (secondOutput <= flashAmount) {
    return undefined;
  }

  const pairId = lookupPairId(entryPool.poolAddress, exitPool.poolAddress);
  const tokenPath = [weth, bridgeToken, weth];
  return createRoute(
    "direct",
    "onchain_direct",
    flashAmount,
    weth,
    secondOutput,
    [
      buildStep(entryPool, weth, bridgeToken, firstOutput),
      buildStep(exitPool, bridgeToken, weth, secondOutput)
    ],
    pairId,
    getPairKey(weth, bridgeToken),
    [entryPool.poolAddress, exitPool.poolAddress],
    tokenPath
  );
}

function findTriangularRoutes(
  registry: PriceRegistry,
  pools: PoolState[],
  chain: string,
  weth: string,
  flashAmount: bigint
): { routes: Route[]; firstLegs: number } {
  const routes: Route[] = [];
  const firstLegPools = pools.filter((pool) => includesToken(pool, weth));

  for (const firstPool of firstLegPools) {
    const tokenB = getOtherToken(firstPool, weth);
    if (!tokenB) {
      continue;
    }

    const firstOutput = simulatePoolSwap(firstPool, flashAmount, weth);
    if (shouldEarlyExit(firstOutput, flashAmount)) {
      continue;
    }

    const secondLegPools = pools.filter(
      (pool) => includesToken(pool, tokenB) && !includesToken(pool, weth)
    );

    for (const secondPool of secondLegPools) {
      const tokenC = getOtherToken(secondPool, tokenB);
      if (!tokenC || tokenC === weth) {
        continue;
      }

      const secondOutput = simulatePoolSwap(secondPool, firstOutput, tokenB);
      if (secondOutput === 0n) {
        continue;
      }

      for (const thirdPool of registry.getAllPoolsForPair(chain, tokenC, weth)) {
        const thirdOutput = simulatePoolSwap(thirdPool, secondOutput, tokenC);
        if (thirdOutput <= flashAmount) {
          continue;
        }

        routes.push(
          createRoute(
            "triangular",
            "triangular",
            flashAmount,
            weth,
            thirdOutput,
            [
              buildStep(firstPool, weth, tokenB, firstOutput),
              buildStep(secondPool, tokenB, tokenC, secondOutput),
              buildStep(thirdPool, tokenC, weth, thirdOutput)
            ],
            0,
            [weth, tokenB, tokenC].join(":"),
            [firstPool.poolAddress, secondPool.poolAddress, thirdPool.poolAddress],
            [weth, tokenB, tokenC, weth]
          )
        );
      }
    }
  }

  return { routes, firstLegs: firstLegPools.length };
}

function shouldEarlyExit(output: bigint, input: bigint): boolean {
  return output < (input * TRIANGLE_EARLY_EXIT_BPS) / BASIS_POINTS;
}

function createRoute(
  type: Route["type"],
  source: Route["source"],
  inputAmount: bigint,
  inputToken: string,
  output: bigint,
  steps: SwapStep[],
  pairId: number,
  pairKey: string,
  poolAddresses: string[],
  tokenPath: string[]
): Route {
  const profit = output > inputAmount ? output - inputAmount : 0n;

  return {
    type,
    source,
    steps,
    inputToken,
    inputAmount,
    expectedOutput: output,
    expectedProfit: profit,
    pairKey,
    poolAddresses,
    tokenPath,
    pairId,
    quoteProvenance: 'heuristic' as const
  };
}

function lookupPairId(poolA: string, poolB: string): number {
  const db = getDb();
  const a = poolA.toLowerCase();
  const b = poolB.toLowerCase();
  const row = db.prepare(
    "SELECT id FROM pairs WHERE (LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?) OR (LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?)"
  ).get(a, b, b, a) as { id: number } | undefined;
  return row?.id ?? 0;
}

function buildStep(
  pool: PoolState,
  tokenIn: string,
  tokenOut: string,
  expectedOutput: bigint
): SwapStep {
  const dex = getDexConfigByName(pool.dex);

  return {
    dexType: dex.dexTypeId,
    router: dex.routerAddress,
    tokenIn,
    tokenOut,
    fee: pool.dexType === "v3" ? pool.feeBps * 100 : 0,
    amountOutMin: expectedOutput,
    extraData: "0x"
  };
}

function simulatePoolSwap(pool: PoolState, amountIn: bigint, tokenIn: string): bigint {
  const zeroForOne = tokenIn.toLowerCase() === pool.token0.toLowerCase();

  if (pool.dexType === "v2" && pool.reserve0 && pool.reserve1) {
    return simulateV2Swap(
      pool.reserve0,
      pool.reserve1,
      amountIn,
      pool.feeBps,
      zeroForOne
    );
  }

  if (
    pool.dexType === "v3" &&
    pool.sqrtPriceX96 &&
    pool.liquidity !== undefined &&
    pool.tick !== undefined
  ) {
    return simulateV3Swap(
      pool.sqrtPriceX96,
      pool.liquidity,
      pool.tick,
      amountIn,
      pool.feeBps,
      zeroForOne
    );
  }

  return 0n;
}

function getOtherToken(pool: PoolState, token: string): string | undefined {
  if (pool.token0.toLowerCase() === token) {
    return pool.token1.toLowerCase();
  }

  if (pool.token1.toLowerCase() === token) {
    return pool.token0.toLowerCase();
  }

  return undefined;
}

function includesToken(pool: PoolState, token: string): boolean {
  return (
    pool.token0.toLowerCase() === token || pool.token1.toLowerCase() === token
  );
}

function getPairKey(token0: string, token1: string): string {
  return [token0.toLowerCase(), token1.toLowerCase()].sort().join(":");
}
