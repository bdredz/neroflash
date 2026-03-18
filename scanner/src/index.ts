import "dotenv/config";
import pino from "pino";
import { formatEther, parseEther } from "viem";
import {
  MAX_FLASH_AMOUNT,
  closeDatabase,
  getActivePairs,
  getSystemState,
  initDatabase,
  upsertHeartbeat,
  type ChainConfig,
  type Route
} from "neroflash-shared";
import { getChainConfig } from "./config/chains";
import { getDexConfigByName } from "./config/dexes";
import { ETH_PRICE_USD } from "./config/eth-price";
import { checkProfitability } from "./core/profitability";
import { PoolMonitor } from "./core/pool-monitor";
import { PriceRegistry } from "./core/price-registry";
import { findRoutes } from "./core/route-finder";
import { logTrade } from "./data/trade-logger";
import { buildArbTx } from "./execution/tx-builder";
import { estimateGas } from "./execution/gas-estimator";
import { submitTransaction } from "./execution/tx-submitter";

const logger = pino({ name: "scanner" });

let routesEvaluated = 0;
let paperTradesLogged = 0;

interface CliArgs {
  chain: string;
  paper: boolean;
}

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const chain = getChainConfig(args.chain);
  const registry = new PriceRegistry();
  let isEvaluating = false;
  const monitor = new PoolMonitor({
    chain,
    registry,
    logger,
    onPoolUpdate: async () => {
      if (isEvaluating) {
        return;
      }

      isEvaluating = true;
      await evaluateRoutes(args.paper, chain, registry);
      isEvaluating = false;
    }
  });

  initDatabase();
  seedPools(monitor, chain.name);
  registerShutdown(monitor);
  await monitor.start();

  const writeHeartbeat = (): void => {
    upsertHeartbeat({
      chain: chain.name,
      timestamp: Math.floor(Date.now() / 1000),
      poolsCount: registry.getAllPools(chain.name).length,
      routesEvaluated,
      paperTrades: paperTradesLogged,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000)
    });
  };

  writeHeartbeat(); // Immediate first heartbeat so /health works right away
  setInterval(writeHeartbeat, 60_000);
  logger.info({ chain: chain.name, paper: args.paper }, "scanner started");
}

function parseArgs(args: string[]): CliArgs {
  const chainIndex = args.indexOf("--chain");
  const hasChainValue = chainIndex >= 0 && args[chainIndex + 1] !== undefined;
  const chain = hasChainValue ? args[chainIndex + 1] : "base";

  return {
    chain,
    paper: args.includes("--paper")
  };
}

function seedPools(monitor: PoolMonitor, chain: string): void {
  for (const pair of getActivePairs(chain)) {
    const dexA = getDexConfigByName(pair.dexA);
    const dexB = getDexConfigByName(pair.dexB);
    void monitor.addPool({
      poolAddress: pair.poolAAddr,
      dex: dexA,
      token0: pair.tokenIn,
      token1: pair.tokenOut,
      feeBps: dexA.defaultFeeBps
    });
    void monitor.addPool({
      poolAddress: pair.poolBAddr,
      dex: dexB,
      token0: pair.tokenIn,
      token1: pair.tokenOut,
      feeBps: dexB.defaultFeeBps
    });
  }
}

async function evaluateRoutes(
  paper: boolean,
  chain: ChainConfig,
  registry: PriceRegistry
): Promise<void> {
  if (getSystemState("system_paused") === "true") {
    return;
  }

  const flashAmount = getFlashAmountWei();
  const routes = findRoutes(registry, chain.name, flashAmount);
  routesEvaluated += routes.length;
  const startedAt = Date.now();

  for (const route of routes) {
    await processRoute(paper, chain, route, startedAt);
  }
}

async function processRoute(
  paper: boolean,
  chain: ChainConfig,
  route: Route,
  startedAt: number
): Promise<void> {
  try {
    const gasEstimate = await estimateGas(chain, route.steps.length);
    const profitability = checkProfitability(route, gasEstimate.gasPriceWei, ETH_PRICE_USD);

    if (!profitability.profitable) {
      return;
    }

    if (paper) {
      writePaperTrade(chain.name, route, profitability.netProfitUsd, profitability.flashFee, gasEstimate.gasCostUsd, startedAt);
      return;
    }

    await writeLiveTrade(chain, route, profitability.netProfitUsd, profitability.flashFee, gasEstimate.gasCostUsd, startedAt);
  } catch (error) {
    logger.error(
      {
        chain: chain.name,
        routeType: route.type,
        err: error instanceof Error ? error.message : "Unknown route processing error"
      },
      "route processing failed"
    );
  }
}

function writePaperTrade(
  chainName: string,
  route: Route,
  expectedPnl: number,
  flashFeeWei: bigint,
  gasCostUsd: number,
  startedAt: number
): void {
  paperTradesLogged++;
  logTrade({
    chain: chainName,
    route,
    expectedPnl,
    actualPnl: 0,
    gasCost: gasCostUsd,
    flashFee: weiToUsd(flashFeeWei),
    txHash: "",
    status: "paper",
    detectionMs: Date.now() - startedAt,
    executionMs: 0,
    blockNumber: 0
  });
  logger.info(
    { chain: chainName, routeType: route.type, netProfitUsd: expectedPnl },
    "paper opportunity"
  );
}

async function writeLiveTrade(
  chain: ChainConfig,
  route: Route,
  expectedPnl: number,
  flashFeeWei: bigint,
  gasCostUsd: number,
  startedAt: number
): Promise<void> {
  const txStartedAt = Date.now();
  const txData = buildArbTx(route, chain);
  const result = await submitTransaction(txData, chain);

  logTrade({
    chain: chain.name,
    route,
    expectedPnl,
    actualPnl: weiToUsd(result.actualProfit),
    gasCost: gasCostUsd,
    flashFee: weiToUsd(flashFeeWei),
    txHash: result.txHash,
    status: result.status,
    detectionMs: txStartedAt - startedAt,
    executionMs: Date.now() - txStartedAt,
    blockNumber: result.blockNumber
  });
  logger.info(
    { chain: chain.name, txHash: result.txHash, status: result.status },
    "transaction submitted"
  );
}

function getFlashAmountWei(): bigint {
  const flashAmountUsd = Number(process.env.FLASH_AMOUNT_USD ?? MAX_FLASH_AMOUNT);
  return parseEther((flashAmountUsd / ETH_PRICE_USD).toFixed(6));
}

function weiToUsd(amountWei: bigint): number {
  return Number(formatEther(amountWei)) * ETH_PRICE_USD;
}

function registerShutdown(monitor: PoolMonitor): void {
  const shutdown = async (): Promise<void> => {
    await monitor.stop();
    closeDatabase();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

void main().catch((error: unknown) => {
  logger.error(
    { err: error instanceof Error ? error.message : "Unknown scanner error" },
    "scanner failed"
  );
  process.exitCode = 1;
});
