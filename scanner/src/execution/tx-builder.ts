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

const BASIS_POINTS = 10_000n;

/**
 * V1 route-family-specific slippage tolerances (Node 4.2).
 * Applied to native-quoted amountOutMin per step.
 * Key = chain name, value = tolerance in basis points to SUBTRACT.
 * E.g., 15 bps = multiply by (10000 - 15) / 10000.
 */
const V1_SLIPPAGE_TOLERANCE_BPS: Record<string, bigint> = {
  base: 15n,      // Base direct WETH/USDC: 10-15 bps
  arbitrum: 20n,  // Arbitrum direct WETH/USDC: 10-20 bps
};
const DEFAULT_SLIPPAGE_BPS = 50n; // Fallback for heuristic / unknown chains

export function buildArbTx(route: Route, chain: ChainConfig, paper: boolean): BuiltArbTx {
  if (!chain.contractAddress) {
    throw new Error(`Missing contractAddress for ${chain.name}`);
  }

  // Zero-trust: block heuristic quotes from driving live executable params
  if (!paper && route.quoteProvenance === 'heuristic') {
    throw new Error(
      `[zero-trust] Cannot build live tx from heuristic quotes. ` +
      `Route ${route.pairKey} requires native quote provenance for submission.`
    );
  }

  // Node 4.1: minProfit=0 for paper/preflight — move profit gating off-chain
  // For paper mode, set minProfit=0 so sim failures reflect execution truth,
  // not inflated profit gates from heuristic estimates.
  const minProfit = paper ? 0n : getMinProfit(route.expectedProfit);

  // Node 4.2: route-family-specific slippage tolerance from native quotes
  const slippageBps = route.quoteProvenance === 'native'
    ? (V1_SLIPPAGE_TOLERANCE_BPS[chain.name] ?? DEFAULT_SLIPPAGE_BPS)
    : DEFAULT_SLIPPAGE_BPS;
  const slippageMultiplier = BASIS_POINTS - slippageBps;

  // Node 7.1: separate paper diagnostic timing from live execution timing
  const deadlineSecs = paper ? 120 : 30;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + deadlineSecs);
  const params = {
    baseToken: route.inputToken as Address,
    amountIn: route.inputAmount,
    steps: route.steps.map((step) => ({
      ...step,
      router: step.router as Address,
      tokenIn: step.tokenIn as Address,
      tokenOut: step.tokenOut as Address,
      extraData: step.extraData as Hex,
      amountOutMin: (step.amountOutMin * slippageMultiplier) / BASIS_POINTS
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
