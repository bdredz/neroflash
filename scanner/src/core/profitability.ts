import { formatEther } from "viem";
import {
  getRouteGasLimit,
  MIN_PROFIT_USD,
  type ProfitabilityResult,
  type Route
} from "neroflash-shared";

const FLASH_FEE_BPS = 5n;
const BASIS_POINTS = 10_000n;

function toUsd(amountWei: bigint, ethPriceUsd: number): number {
  return Number(formatEther(amountWei)) * ethPriceUsd;
}

export function checkProfitability(
  route: Route,
  gasPriceWei: bigint,
  ethPriceUsd: number
): ProfitabilityResult {
  const grossProfit = route.expectedProfit;
  const flashFee = (route.inputAmount * FLASH_FEE_BPS) / BASIS_POINTS;
  const gasCostWei = gasPriceWei * BigInt(getRouteGasLimit(route.steps.length));
  const netProfitUsd =
    toUsd(grossProfit, ethPriceUsd) -
    toUsd(flashFee, ethPriceUsd) -
    toUsd(gasCostWei, ethPriceUsd);

  return {
    grossProfit,
    flashFee,
    gasCostWei,
    netProfitUsd,
    profitable: netProfitUsd > MIN_PROFIT_USD
  };
}
