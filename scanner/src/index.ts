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
import { getHealthyEthQuote } from "./runtime/price-health";
import { processRouteCandidate } from "./runtime/route-processor";
import { runPreLadderAdmissionAudit } from "./runtime/pre-ladder-admission";
import { getFlashAmountCohorts } from "./runtime/flash-amount-cohorts";
import {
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
  await seedPools(monitor, chain, logger);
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

  const priceQuote = await getHealthyEthQuote(chain, priceService, runtimeHealth, logger);
  if (!priceQuote) {
    return;
  }

  const flashAmountCohorts = await getFlashAmountCohorts(priceQuote, chain, paper);

  for (const cohort of flashAmountCohorts) {
    const scanResult = findRoutes(registry, chain.name, cohort.flashAmountWei, logger);
    const { routes, stats, rejectedDirectCandidates } = scanResult;
    routesEvaluated += routes.length;
    const startedAt = Date.now();

    logger.info(
      {
        event: "route_scan_summary",
        chain: chain.name,
        scanCohort: cohort.label,
        isPaperEconomicsExperiment: cohort.isExperiment,
        configuredFlashAmountUsd: cohort.flashAmountUsd,
        effectiveFlashAmountWei: cohort.flashAmountWei.toString(),
        flashAmountCapSource: cohort.flashAmountCapSource,
        poolsScanned: stats.poolsScanned,
        directCandidatePairs: stats.directCandidatePairs,
        directProfitable: stats.directProfitable,
        directRejectedInvalidPoolCombo: stats.directRejectedInvalidPoolCombo,
        directRejectedFirstOutputZero: stats.directRejectedFirstOutputZero,
        directRejectedSecondLegNonPositive: stats.directRejectedSecondLegNonPositive,
        triangularFirstLegs: stats.triangularFirstLegs,
        triangularProfitable: stats.triangularProfitable,
        v1FilteredNonApproved: stats.v1FilteredNonApproved,
        paperExperimentId: process.env.PAPER_EXPERIMENT_ID ?? undefined,
        totalRoutes: routes.length,
        feeVariantPoolsMonitored: stats.feeVariantPoolsMonitored
      },
      "route scan complete"
    );

    await runPreLadderAdmissionAudit({
      chain,
      priceQuote,
      rejectedDirectCandidates,
      logger,
      scanCohort: cohort.label,
      flashAmountUsd: cohort.flashAmountUsd,
      isPaperEconomicsExperiment: cohort.isExperiment,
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
}

void main().catch((error: unknown) => {
  logger.error(
    { err: error instanceof Error ? error.message : "Unknown scanner error" },
    "scanner failed"
  );
  process.exitCode = 1;
});
