import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  toEventSelector,
  type Address,
  type Hex,
  type PublicClient
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  FlashArbExecutorABI,
  type ChainConfig
} from "neroflash-shared";
import { NonceManager } from "./nonce-manager";

export interface TradeResult {
  txHash: Hex;
  blockNumber: number;
  status: "success" | "reverted" | "failed";
  actualProfit: bigint;
  gasUsed: bigint;
}

export interface SubmitTxData {
  to: Address;
  data: Hex;
  value: 0n;
}

const nonceManagers = new Map<string, NonceManager>();
const ARB_EXECUTED_TOPIC = toEventSelector(
  "ArbExecuted(address,uint256,uint256,uint256,bool)"
);

export async function submitTransaction(
  txData: SubmitTxData,
  chain: ChainConfig
): Promise<TradeResult> {
  try {
    const privateKey = getPrivateKey();
    const account = privateKeyToAccount(privateKey);
    const publicClient = createPublicClient({
      transport: http(chain.httpRpc)
    });
    const walletClient = createWalletClient({
      account,
      transport: http(chain.httpRpc)
    });
    const nonceManager = getNonceManager(chain.name, publicClient, account.address);
    const gasEstimate = await publicClient.estimateGas({
      account: account.address,
      to: txData.to,
      data: txData.data,
      value: txData.value
    });
    const hash = await walletClient.sendTransaction({
      account,
      chain: undefined,
      nonce: await nonceManager.next(),
      to: txData.to,
      data: txData.data,
      value: txData.value,
      gas: gasEstimate
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const actualProfit = extractProfit(receipt.logs);
    const status = receipt.status === "success" ? "success" : "reverted";

    return {
      txHash: hash,
      blockNumber: Number(receipt.blockNumber),
      status,
      actualProfit,
      gasUsed: receipt.gasUsed
    };
  } catch (error) {
    throw new Error(
      error instanceof Error ? error.message : "Unknown transaction submission error"
    );
  }
}

function getNonceManager(
  chainName: string,
  publicClient: PublicClient,
  account: Address
): NonceManager {
  const key = `${chainName}:${account.toLowerCase()}`;
  const existing = nonceManagers.get(key);

  if (existing) {
    return existing;
  }

  const nextManager = new NonceManager(publicClient, account);
  nonceManagers.set(key, nextManager);
  return nextManager;
}

function extractProfit(logs: readonly { data: Hex; topics: readonly Hex[] }[]): bigint {
  for (const log of logs) {
    if (log.topics.length === 0 || log.topics[0] !== ARB_EXECUTED_TOPIC) {
      continue;
    }

    const decoded = decodeEventLog({
      abi: FlashArbExecutorABI,
      eventName: "ArbExecuted",
      data: log.data,
      topics: log.topics as [Hex, ...Hex[]]
    });

    const profit = getProfitFromArgs(decoded.args);
    if (profit !== undefined) {
      return profit;
    }
  }

  return 0n;
}

function getProfitFromArgs(args: unknown): bigint | undefined {
  if (Array.isArray(args)) {
    const profit = args[2];
    return typeof profit === "bigint" ? profit : undefined;
  }

  if (!args || typeof args !== "object") {
    return undefined;
  }

  const maybeProfit = (args as Record<string, unknown>).profit;
  return typeof maybeProfit === "bigint" ? maybeProfit : undefined;
}

function getPrivateKey(): Hex {
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;

  if (!privateKey) {
    throw new Error("Missing DEPLOYER_PRIVATE_KEY");
  }

  return privateKey as Hex;
}
