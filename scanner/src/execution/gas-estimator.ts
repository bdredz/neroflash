import {
  createPublicClient,
  formatEther,
  http,
  parseGwei,
  type PublicClient
} from "viem";
import { getRouteGasLimit, type ChainConfig, type GasEstimate } from "neroflash-shared";

const clientCache = new Map<string, PublicClient>();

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
  stepCount: number,
  ethPriceUsd: number
): Promise<GasEstimate> {
  const startedAt = Date.now();
  try {
    const publicClient = getPublicClient(chain);
    const gasPriceWei = await publicClient
      .getGasPrice()
      .catch(() => getFallbackGasPrice());
    const gasLimit = getRouteGasLimit(stepCount);
    const gasCostUsd =
      Number(formatEther(gasPriceWei * BigInt(gasLimit))) * ethPriceUsd;
    const source = gasPriceWei === getFallbackGasPrice() ? "fallback" : "rpc";

    return {
      gasPriceWei,
      gasLimit,
      gasCostUsd,
      latencyMs: Date.now() - startedAt,
      source
    };
  } catch (error) {
    throw new Error(
      error instanceof Error ? error.message : "Unknown gas estimation error"
    );
  }
}
