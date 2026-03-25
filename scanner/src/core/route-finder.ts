import { getDb, type PoolState, type Route, type SwapStep, isV1ApprovedBridgeToken } from "neroflash-shared";
import type { Logger } from "pino";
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
  directRejectedInvalidPoolCombo: number;
  directRejectedFirstOutputZero: number;
  directRejectedSecondLegNonPositive: number;
  triangularFirstLegs: number;
  triangularProfitable: number;
  v1FilteredNonApproved: number;
  feeVariantPoolsMonitored: number;
}

export type DirectRejectionReason =
  | "invalid_pool_combo"
  | "first_output_zero"
  | "second_output_lte_input";

export interface RejectedDirectCandidate {
  chain: string;
  pairKey: string;
  entryPoolAddress: string;
  exitPoolAddress: string;
  entryDex: string;
  exitDex: string;
  entryPoolFeeBps: number;
  exitPoolFeeBps: number;
  flashAmountWei: bigint;
  bridgeToken?: string;
  firstOutputWei: bigint;
  secondOutputWei: bigint;
  rejectionReason: DirectRejectionReason;
  routeForQuote?: Route;
}

export interface RouteScanResult {
  routes: Route[];
  stats: RouteScanStats;
  rejectedDirectCandidates: RejectedDirectCandidate[];
}

export function findRoutes(
  registry: PriceRegistry,
  chain: string,
  flashAmount: bigint,
  logger?: Logger
): RouteScanResult {
  const weth = getChainConfig(chain).weth.toLowerCase();
  const pools = registry.getAllPools(chain);

  // Count V3 pools with fee tiers that differ from their DEX default
  const feeVariantPoolsMonitored = pools.filter(p => {
    if (p.dexType !== 'v3') return false;
    try {
      const dex = getDexConfigByName(p.dex);
      return p.feeBps !== dex.defaultFeeBps;
    } catch {
      return false;
    }
  }).length;

  const directResult = findDirectRoutes(registry, chain, weth, flashAmount, logger);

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
      directRejectedInvalidPoolCombo: directResult.rejectedInvalidPoolCombo,
      directRejectedFirstOutputZero: directResult.rejectedFirstOutputZero,
      directRejectedSecondLegNonPositive: directResult.rejectedSecondLegNonPositive,
      triangularFirstLegs: 0,
      triangularProfitable: 0,
      v1FilteredNonApproved,
      feeVariantPoolsMonitored
    },
    rejectedDirectCandidates: directResult.rejectedCandidates,
  };
}

function findDirectRoutes(
  registry: PriceRegistry,
  chain: string,
  weth: string,
  flashAmount: bigint,
  logger?: Logger
): {
  routes: Route[];
  candidatePairs: number;
  rejectedInvalidPoolCombo: number;
  rejectedFirstOutputZero: number;
  rejectedSecondLegNonPositive: number;
  rejectedCandidates: RejectedDirectCandidate[];
} {
  const routes: Route[] = [];
  const rejectedCandidates: RejectedDirectCandidate[] = [];
  const candidates = registry
    .getAllPools(chain)
    .filter((pool) => includesToken(pool, weth));
  const pairKeys = new Set<string>(
    candidates.map((pool) => getPairKey(pool.token0, pool.token1))
  );
  let rejectedInvalidPoolCombo = 0;
  let rejectedFirstOutputZero = 0;
  let rejectedSecondLegNonPositive = 0;

  for (const pairKey of pairKeys) {
    const [token0, token1] = pairKey.split(":");
    const pairPools = registry.getAllPoolsForPair(chain, token0, token1);

    for (let i = 0; i < pairPools.length; i += 1) {
      for (let j = 0; j < pairPools.length; j += 1) {
        if (i === j) {
          continue;
        }

        const outcome = buildDirectRoute(chain, pairKey, pairPools[i], pairPools[j], weth, flashAmount);
        if (outcome.route) {
          routes.push(outcome.route);
          continue;
        }
        if (outcome.rejection) {
          rejectedCandidates.push(outcome.rejection);
          logDirectRejection(logger, outcome.rejection);
          switch (outcome.rejection.rejectionReason) {
            case "invalid_pool_combo":
              rejectedInvalidPoolCombo++;
              break;
            case "first_output_zero":
              rejectedFirstOutputZero++;
              break;
            case "second_output_lte_input":
              rejectedSecondLegNonPositive++;
              break;
          }
        }
      }
    }
  }

  return {
    routes,
    candidatePairs: pairKeys.size,
    rejectedInvalidPoolCombo,
    rejectedFirstOutputZero,
    rejectedSecondLegNonPositive,
    rejectedCandidates,
  };
}

function buildDirectRoute(
  chain: string,
  pairKey: string,
  entryPool: PoolState,
  exitPool: PoolState,
  weth: string,
  flashAmount: bigint
): { route?: Route; rejection?: RejectedDirectCandidate } {
  const bridgeToken = getOtherToken(entryPool, weth);

  if (!bridgeToken || !includesToken(exitPool, bridgeToken) || !includesToken(exitPool, weth)) {
    return {
      rejection: createRejectedDirectCandidate({
        chain,
        pairKey,
        entryPool,
        exitPool,
        flashAmount,
        rejectionReason: "invalid_pool_combo",
      }),
    };
  }

  const firstOutput = simulatePoolSwap(entryPool, flashAmount, weth);
  if (firstOutput === 0n) {
    return {
      rejection: createRejectedDirectCandidate({
        chain,
        pairKey,
        entryPool,
        exitPool,
        flashAmount,
        bridgeToken,
        firstOutput,
        rejectionReason: "first_output_zero",
      }),
    };
  }

  const secondOutput = simulatePoolSwap(exitPool, firstOutput, bridgeToken);
  if (secondOutput <= flashAmount) {
    return {
      rejection: createRejectedDirectCandidate({
        chain,
        pairKey,
        entryPool,
        exitPool,
        flashAmount,
        bridgeToken,
        firstOutput,
        secondOutput,
        rejectionReason: "second_output_lte_input",
        routeForQuote: createDirectQuoteCandidate(entryPool, exitPool, weth, bridgeToken, flashAmount, firstOutput, secondOutput, pairKey),
      }),
    };
  }

  const pairId = lookupPairId(entryPool.poolAddress, exitPool.poolAddress);
  const tokenPath = [weth, bridgeToken, weth];
  return {
    route: createRoute(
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
    ),
  };
}

function createDirectQuoteCandidate(
  entryPool: PoolState,
  exitPool: PoolState,
  weth: string,
  bridgeToken: string,
  flashAmount: bigint,
  firstOutput: bigint,
  secondOutput: bigint,
  pairKey: string
): Route {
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
    0,
    pairKey,
    [entryPool.poolAddress, exitPool.poolAddress],
    [weth, bridgeToken, weth]
  );
}

function createRejectedDirectCandidate(input: {
  chain: string;
  pairKey: string;
  entryPool: PoolState;
  exitPool: PoolState;
  flashAmount: bigint;
  bridgeToken?: string;
  firstOutput?: bigint;
  secondOutput?: bigint;
  rejectionReason: DirectRejectionReason;
  routeForQuote?: Route;
}): RejectedDirectCandidate {
  return {
    chain: input.chain,
    pairKey: input.pairKey,
    entryPoolAddress: input.entryPool.poolAddress,
    exitPoolAddress: input.exitPool.poolAddress,
    entryDex: input.entryPool.dex,
    exitDex: input.exitPool.dex,
    entryPoolFeeBps: input.entryPool.feeBps,
    exitPoolFeeBps: input.exitPool.feeBps,
    flashAmountWei: input.flashAmount,
    bridgeToken: input.bridgeToken,
    firstOutputWei: input.firstOutput ?? 0n,
    secondOutputWei: input.secondOutput ?? 0n,
    rejectionReason: input.rejectionReason,
    routeForQuote: input.routeForQuote,
  };
}

function logDirectRejection(logger: Logger | undefined, rejection: RejectedDirectCandidate): void {
  if (!logger) {
    return;
  }
  const heuristicGrossProfitWei = rejection.secondOutputWei - rejection.flashAmountWei;
  logger.info({
    event: "pre_ladder_direct_rejected",
    chain: rejection.chain,
    pairKey: rejection.pairKey,
    entryPoolAddress: rejection.entryPoolAddress,
    exitPoolAddress: rejection.exitPoolAddress,
    entryDex: rejection.entryDex,
    exitDex: rejection.exitDex,
    entryPoolFeeBps: rejection.entryPoolFeeBps,
    exitPoolFeeBps: rejection.exitPoolFeeBps,
    flashAmountWei: rejection.flashAmountWei.toString(),
    bridgeToken: rejection.bridgeToken,
    firstOutputWei: rejection.firstOutputWei.toString(),
    secondOutputWei: rejection.secondOutputWei.toString(),
    heuristicGrossProfitWei: heuristicGrossProfitWei.toString(),
    rejectionReason: rejection.rejectionReason,
    quoteComparable: Boolean(rejection.routeForQuote),
  }, "pre_ladder_direct_rejected");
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
