import { encodeFunctionData, parseEther, type Address, type Hex } from "viem";
import {
  FlashArbExecutorABI,
  type ArbParams,
  type ChainConfig,
  type Route
} from "neroflash-shared";
import { ETH_PRICE_USD } from "../config/eth-price";
import { getRawApiKey } from "../utils/flash-arb-executor-abi";

export interface BuiltArbTx {
  to: Address;
  data: Hex;
  value: 0n;
}

const SLIPPAGE_BPS = 9_950n;
const BASIS_POINTS = 10_000n;

export function buildArbTx(route: Route, chain: ChainConfig): BuiltArbTx {
  if (!chain.contractAddress) {
    throw new Error(`Missing contractAddress for ${chain.name}`);
  }

  const minProfit = getMinProfit(route.expectedProfitUsd);
  const params = {
    baseToken: route.inputToken as Address,
    amountIn: route.inputAmount,
    steps: route.steps.map((step) => ({
      ...step,
      router: step.router as Address,
      tokenIn: step.tokenIn as Address,
      tokenOut: step.tokenOut as Address,
      extraData: step.extraData as Hex,
      amountOutMin: (step.amountOutMin * SLIPPAGE_BPS) / BASIS_POINTS
    })),
    minProfit,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 120),
    useFlashLoan: true,
    revertOnFailure: true
  } satisfies ArbParams;

  return {
    to: chain.contractAddress as Address,
    data: encodeFunctionData({
      abi: FlashArbExecutorABI,
      functionName: "execute",
      args: [getRawApiKey(), params]
    }),
    value: 0n
  };
}

function getMinProfit(expectedProfitUsd: number): bigint {
  if (!Number.isFinite(expectedProfitUsd)) {
    throw new Error("Invalid expectedProfitUsd");
  }

  const expectedProfitEth = Math.max(expectedProfitUsd / ETH_PRICE_USD, 0);
  const expectedProfitWei = parseEther(expectedProfitEth.toFixed(18));
  return expectedProfitWei / 2n;
}
