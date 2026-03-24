import {
  createPublicClient,
  http,
  type Address,
  type Hex,
  type PublicClient
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { ChainConfig } from "neroflash-shared";

export interface SimulationResult {
  success: boolean;
  blockNumber: bigint;
  latencyMs: number;
  revertReason?: string;
  rawError?: unknown;
}

export interface SimulateTxData {
  to: Address;
  data: Hex;
  value: 0n;
}

const clientCache = new Map<string, PublicClient>();
let cachedAccountAddress: Address | undefined;

function getPublicClient(chain: ChainConfig): PublicClient {
  const existing = clientCache.get(chain.name);
  if (existing) return existing;

  const client = createPublicClient({
    transport: http(chain.httpRpc)
  });
  clientCache.set(chain.name, client);
  return client;
}

function getAccountAddress(): Address {
  if (cachedAccountAddress) return cachedAccountAddress;

  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;
  if (!privateKey) {
    throw new Error("Missing DEPLOYER_PRIVATE_KEY for simulation");
  }

  const account = privateKeyToAccount(privateKey as Hex);
  cachedAccountAddress = account.address;
  return cachedAccountAddress;
}

/**
 * Simulates a transaction via eth_call against current on-chain state.
 * Returns whether the transaction would succeed or revert, without broadcasting.
 *
 * This is used for paper trading to validate that an arbitrage opportunity
 * would actually execute on-chain, catching issues like:
 * - Pool state drift since last event update
 * - Slippage exceeding contract minimums
 * - Flash loan repayment failures
 * - Contract-level validation failures
 */
export async function simulateTransaction(
  txData: SimulateTxData,
  chain: ChainConfig
): Promise<SimulationResult> {
  const startedAt = Date.now();
  const client = getPublicClient(chain);
  const account = getAccountAddress();

  try {
    const blockNumber = await client.getBlockNumber();

    await client.call({
      account,
      to: txData.to,
      data: txData.data,
      value: txData.value,
      blockNumber
    });

    return {
      success: true,
      blockNumber,
      latencyMs: Date.now() - startedAt
    };
  } catch (error) {
    const blockNumber = await client.getBlockNumber().catch(() => 0n);
    const revertReason =
      error instanceof Error ? error.message : "Unknown simulation error";

    return {
      success: false,
      blockNumber,
      latencyMs: Date.now() - startedAt,
      revertReason,
      rawError: error,
    };
  }
}
