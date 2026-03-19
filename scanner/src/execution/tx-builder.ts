import { encodeFunctionData, parseEther, type Address, type Hex } from "viem";
import {
  FlashArbExecutorABI,
  type ArbParams,
  type ChainConfig,
  type Route
} from "neroflash-shared";
import { getRawApiKey } from "../utils/flash-arb-executor-abi";

export interface BuiltArbTx {
  to: Address;
  data: Hex;
  value: 0n;
  metadata: {
    deadline: bigint;
    minProfit: bigint;
    stepCount: number;
    useFlashLoan: boolean;
    revertOnFailure: boolean;
  };
}

const SLIPPAGE_BPS = 9_950n;
const BASIS_POINTS = 10_000n;

export function buildArbTx(route: Route, chain: ChainConfig): BuiltArbTx {
  if (!chain.contractAddress) {
    throw new Error(`Missing contractAddress for ${chain.name}`);
  }

  const minProfit = getMinProfit(route.expectedProfit);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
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
    deadline,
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
    value: 0n,
    metadata: {
      deadline,
      minProfit,
      stepCount: route.steps.length,
      useFlashLoan: true,
      revertOnFailure: true
    }
  };
}

function getMinProfit(expectedProfit: bigint): bigint {
  if (expectedProfit < 0n) {
    throw new Error("Invalid expectedProfit");
  }

  if (expectedProfit === 0n) {
    return parseEther("0");
  }

  return expectedProfit / 2n;
}
