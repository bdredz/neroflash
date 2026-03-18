import {
  createPublicClient,
  formatEther,
  http,
  parseGwei,
  type PublicClient
} from "viem";
import type { ChainConfig, GasEstimate } from "neroflash-shared";
import { ETH_PRICE_USD } from "../config/eth-price";

const clientCache = new Map<string, PublicClient>();

function getGasLimit(stepCount: number): number {
  if (stepCount <= 2) {
    return 300_000;
  }

  if (stepCount === 3) {
    return 450_000;
  }

  return 600_000;
}

function getFallbackGasPrice(): bigint {
  return parseGwei(process.env.DEFAULT_GAS_PRICE_GWEI ?? "0.05");
}

function getPublicClient(chain: ChainConfig): PublicClient {
  const existing = clientCache.get(chain.name);
  if (existing) {
    return existing;
  }

  const client = createPublicClient({
    transport: http(chain.httpRpc)
  });
  clientCache.set(chain.name, client);
  return client;
}

export async function estimateGas(
  chain: ChainConfig,
  stepCount: number
): Promise<GasEstimate> {
  try {
    const publicClient = getPublicClient(chain);
    const gasPriceWei = await publicClient
      .getGasPrice()
      .catch(() => getFallbackGasPrice());
    const gasLimit = getGasLimit(stepCount);
    const gasCostUsd =
      Number(formatEther(gasPriceWei * BigInt(gasLimit))) * ETH_PRICE_USD;

    return { gasPriceWei, gasLimit, gasCostUsd };
  } catch (error) {
    throw new Error(
      error instanceof Error ? error.message : "Unknown gas estimation error"
    );
  }
}
