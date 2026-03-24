import "dotenv/config";
import pino from "pino";
import {
  isChainPaused,
  initDatabase,
  type PriceQuote,
  upsertHeartbeat,
  type ChainConfig
} from "neroflash-shared";
import { getChainConfig } from "./config/chains";
import { PoolMonitor } from "./core/pool-monitor";
import { PriceRegistry } from "./core/price-registry";
import { findRoutes } from "./core/route-finder";
import { PriceService } from "./feeds/price-service";
import { ProbabilityBrain } from "./brain/probability-brain";
import { RuntimeHealthTracker } from "./monitoring/runtime-health";
import { processRouteCandidate } from "./runtime/route-processor";
import { runPreLadderAdmissionAudit } from "./runtime/pre-ladder-admission";
import {
  getFlashAmountWei,
  parseArgs,
  registerShutdown,
  seedPools,
  validatePairLinkage
} from "./runtime/scanner-setup";

const logger = pino({ name: "scanner" });

let routesEvaluated = 0;
let paperTradesLogged = 0;
let lastPauseLogAt: number | undefined;

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const chain = getChainConfig(args.chain);
  const registry = new PriceRegistry();
  const priceService = new PriceService();
  const runtimeHealth = new RuntimeHealthTracker();
  const brain = new ProbabilityBrain(chain.name, logger);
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
      await evaluateRoutes({
        paper: args.paper,
        chain,
        registry,
        priceService,
        runtimeHealth,
        brain
      });
      isEvaluating = false;
    }
  });

  initDatabase();
  validatePairLinkage(chain.name, logger);
  seedPools(monitor, chain.name);
  registerShutdown(monitor, () => {
    brain.stop();
  });
  await monitor.start();
  brain.start(() => runtimeHealth.getSnapshot());

  const writeHeartbeat = (): void => {
    runtimeHealth.writeSummary(chain, monitor);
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

async function evaluateRoutes(
  input: {
    paper: boolean;
    chain: ChainConfig;
    registry: PriceRegistry;
    priceService: PriceService;
    runtimeHealth: RuntimeHealthTracker;
    brain: ProbabilityBrain;
  }
): Promise<void> {
  const { paper, chain, registry, priceService, runtimeHealth, brain } = input;

  const pauseCheck = isChainPaused(chain.name);
  if (pauseCheck.paused) {
    // Log once per minute, not every event
    const now = Date.now();
    if (!lastPauseLogAt || now - lastPauseLogAt > 60_000) {
      const remaining = pauseCheck.expiresAt
        ? `${Math.ceil((pauseCheck.expiresAt - now) / 60_000)}m remaining`
        : 'manual resume required';
      logger.info(
        { event: 'system_paused', chain: chain.name, level: pauseCheck.level, reason: pauseCheck.reason, remaining },
        `scanner paused (${pauseCheck.level}) · ${pauseCheck.reason} · ${remaining}`
      );
      lastPauseLogAt = now;
    }
    // If pause level is 'live' and we're in paper mode, continue evaluating
    if (pauseCheck.level === 'live' && paper) {
      // Paper trades continue during live-only pause
    } else {
      return;
    }
  }

  const priceQuote = await getHealthyEthQuote(chain, priceService, runtimeHealth);
  if (!priceQuote) {
    return;
  }

  const flashAmount = await getFlashAmountWei(priceQuote, chain);
  const scanResult = findRoutes(registry, chain.name, flashAmount, logger);
  const { routes, stats, rejectedDirectCandidates } = scanResult;
  routesEvaluated += routes.length;
  const startedAt = Date.now();

  logger.info(
    {
      event: "route_scan_summary",
      chain: chain.name,
      poolsScanned: stats.poolsScanned,
      directCandidatePairs: stats.directCandidatePairs,
      directProfitable: stats.directProfitable,
      directRejectedInvalidPoolCombo: stats.directRejectedInvalidPoolCombo,
      directRejectedFirstOutputZero: stats.directRejectedFirstOutputZero,
      directRejectedSecondLegNonPositive: stats.directRejectedSecondLegNonPositive,
      triangularFirstLegs: stats.triangularFirstLegs,
      triangularProfitable: stats.triangularProfitable,
      v1FilteredNonApproved: stats.v1FilteredNonApproved,
      totalRoutes: routes.length
    },
    "route scan complete"
  );

  await runPreLadderAdmissionAudit({
    chain,
    priceQuote,
    rejectedDirectCandidates,
    logger,
  });

  for (const route of routes) {
    const outcome = await processRouteCandidate({
      chain,
      paper,
      route,
      priceQuote,
      priceHealth: priceService.getHealth("ETH/USD", chain.name),
      detectedAtMs: startedAt,
      logger,
      runtimeHealth,
      brain
    });
    if (outcome === "paper_accepted") {
      paperTradesLogged += 1;
    }
  }
}

async function getHealthyEthQuote(
  chain: ChainConfig,
  priceService: PriceService,
  runtimeHealth: RuntimeHealthTracker
): Promise<PriceQuote | undefined> {
  const quote = await priceService.getEthUsd(chain.name);
  const health = priceService.getHealth("ETH/USD", chain.name);
  runtimeHealth.recordPrice(health);

  if (!quote || !health?.healthy) {
    logger.warn(
      {
        event: "feed_degraded",
        chain: chain.name,
        priceHealth: health
      },
      "ETH/USD pricing unavailable"
    );
    return undefined;
  }

  return quote;
}

void main().catch((error: unknown) => {
  logger.error(
    { err: error instanceof Error ? error.message : "Unknown scanner error" },
    "scanner failed"
  );
  process.exitCode = 1;
});
