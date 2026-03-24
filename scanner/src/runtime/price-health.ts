import type { ChainConfig, PriceQuote } from "neroflash-shared";
import type { Logger } from "pino";
import { PriceService } from "../feeds/price-service";
import { RuntimeHealthTracker } from "../monitoring/runtime-health";

export async function getHealthyEthQuote(
  chain: ChainConfig,
  priceService: PriceService,
  runtimeHealth: RuntimeHealthTracker,
  logger: Logger,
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
