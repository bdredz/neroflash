import { formatEther } from "viem";
import {
  MIN_PROFIT_USD,
  type ProfitabilityResult,
  type Route
} from "neroflash-shared";

const FLASH_FEE_BPS = 5n;
const BASIS_POINTS = 10_000n;

function getGasUnits(stepCount: number): bigint {
  return BigInt(stepCount <= 2 ? 300_000 : 450_000);
}

function toUsd(amountWei: bigint, ethPriceUsd: number): number {
  return Number(formatEther(amountWei)) * ethPriceUsd;
}

export function checkProfitability(
  route: Route,
  gasPriceWei: bigint,
  ethPriceUsd: number
): ProfitabilityResult {
  const grossProfit =
    route.expectedOutput > route.inputAmount
      ? route.expectedOutput - route.inputAmount
      : 0n;
  const flashFee = (route.inputAmount * FLASH_FEE_BPS) / BASIS_POINTS;
  const gasCostWei = gasPriceWei * getGasUnits(route.steps.length);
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
