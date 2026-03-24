import { parseEther, formatEther } from 'viem';
import type { ChainConfig, NativeQuote, PriceQuote, Route } from 'neroflash-shared';
import { V1_SIZE_LADDER_USD } from 'neroflash-shared';
import { quoteRoute } from '../execution/native-quoter';
import { getEffectiveMaxFlashAmount } from '../execution/contract-limits';

const FLASH_FEE_BPS = 5n;
const BASIS_POINTS = 10_000n;

export interface SizeBandResult {
  sizeUsd: number;
  sizeWei: bigint;
  quotes: NativeQuote[];
  grossProfitWei: bigint;
  flashFeeWei: bigint;
  netProfitEstimateUsd: number;
}

/**
 * Evaluates the V1 size ladder for a route candidate.
 * Returns the best size band (highest positive net) or null if none are positive.
 */
export async function evaluateSizeLadder(
  chain: ChainConfig,
  route: Route,
  priceQuote: PriceQuote,
  gasCostUsd: number,
): Promise<SizeBandResult | null> {
  const bands = V1_SIZE_LADDER_USD[chain.name];
  if (!bands || bands.length === 0) return null;

  const ethPrice = priceQuote.price;

  // Get contract-aware max — use max band + 10% buffer as the config ceiling
  const configMaxWei = parseEther((Math.max(...bands) / ethPrice * 1.1).toFixed(6));
  const { effectiveMaxWei } = await getEffectiveMaxFlashAmount(chain, configMaxWei);

  const results: SizeBandResult[] = [];

  for (const sizeUsd of bands) {
    const sizeWei = parseEther((sizeUsd / ethPrice).toFixed(6));

    // Skip if above contract cap
    if (sizeWei > effectiveMaxWei) continue;

    try {
      const quotes = await quoteRoute(chain, {
        steps: route.steps,
        inputAmount: sizeWei,
      });

      const finalOutput = quotes[quotes.length - 1].amountOutQuoted;
      const grossProfitWei = finalOutput > sizeWei ? finalOutput - sizeWei : 0n;
      const flashFeeWei = (sizeWei * FLASH_FEE_BPS) / BASIS_POINTS;
      const grossProfitUsd = Number(formatEther(grossProfitWei)) * ethPrice;
      const flashFeeUsd = Number(formatEther(flashFeeWei)) * ethPrice;
      const netProfitEstimateUsd = grossProfitUsd - flashFeeUsd - gasCostUsd;

      results.push({
        sizeUsd,
        sizeWei,
        quotes,
        grossProfitWei,
        flashFeeWei,
        netProfitEstimateUsd,
      });
    } catch {
      // Skip this band if quoting fails
      continue;
    }
  }

  // Pick the band with highest positive net
  const positive = results.filter(r => r.netProfitEstimateUsd > 0);
  if (positive.length === 0) return null;

  positive.sort((a, b) => b.netProfitEstimateUsd - a.netProfitEstimateUsd);
  return positive[0];
}
