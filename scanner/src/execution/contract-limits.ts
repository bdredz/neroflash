import { createPublicClient, http, type Address, type PublicClient } from 'viem';
import { FlashArbExecutorABI, type ChainConfig } from 'neroflash-shared';

interface ContractLimits {
  maxTradeAmountWei: bigint;
  fetchedAt: number;
}

const limitsCache = new Map<string, ContractLimits>();
const CACHE_TTL_MS = 60_000; // Refresh every 60s
const clientCache = new Map<string, PublicClient>();

function getClient(chain: ChainConfig): PublicClient {
  const existing = clientCache.get(chain.name);
  if (existing) return existing;
  const client = createPublicClient({ transport: http(chain.httpRpc) });
  clientCache.set(chain.name, client);
  return client;
}

/**
 * Fetches contract maxTradeAmount from on-chain. Caches for 60s.
 * Returns undefined if contract address is not configured or call fails.
 */
export async function getContractMaxTradeAmount(chain: ChainConfig): Promise<bigint | undefined> {
  if (!chain.contractAddress) return undefined;

  const cached = limitsCache.get(chain.name);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.maxTradeAmountWei;
  }

  try {
    const client = getClient(chain);
    const result = await client.readContract({
      address: chain.contractAddress as Address,
      abi: FlashArbExecutorABI as any,
      functionName: 'maxTradeAmount',
    }) as bigint;

    limitsCache.set(chain.name, { maxTradeAmountWei: result, fetchedAt: Date.now() });
    return result;
  } catch {
    // Fall back to cached value if available
    return cached?.maxTradeAmountWei;
  }
}

/**
 * Returns the effective max flash amount in wei, enforcing:
 * 1. env/config MAX_FLASH_AMOUNT (in USD, converted to wei)
 * 2. contract maxTradeAmount (on-chain, in wei)
 * Takes the minimum of both. Contract cap is the hard ceiling.
 */
export async function getEffectiveMaxFlashAmount(
  chain: ChainConfig,
  configMaxWei: bigint,
): Promise<{ effectiveMaxWei: bigint; source: 'config' | 'contract' }> {
  const contractMax = await getContractMaxTradeAmount(chain);

  if (!contractMax) {
    return { effectiveMaxWei: configMaxWei, source: 'config' };
  }

  if (contractMax < configMaxWei) {
    return { effectiveMaxWei: contractMax, source: 'contract' };
  }

  return { effectiveMaxWei: configMaxWei, source: 'config' };
}
