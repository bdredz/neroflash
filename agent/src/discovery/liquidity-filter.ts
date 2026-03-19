import { createPublicClient, erc20Abi, formatEther, http } from 'viem';
import { getChainConfig, PriceService } from 'neroflash-shared';
import logger from '../logger';

const log = logger.child({ component: 'liquidity-filter' });
const priceService = new PriceService();

const KNOWN_TOKENS_BASE = [
  '0x4200000000000000000000000000000000000006', // WETH
  '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC
  '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', // USDbC
  '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', // DAI
  '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf'  // cbBTC
];

export async function filterPool(chain: string, poolAddr: string, type: 'v2'|'v3', t0: string, t1: string) {
  // Thresholds: TVL>$50K, one known token
  const hasKnownToken = KNOWN_TOKENS_BASE.includes(t0) || KNOWN_TOKENS_BASE.includes(t1);
  if (!hasKnownToken) {
    return { passed: false, tvlUsd: 0 };
  }

  // TODO: Implement actual TVL fetching from multicall balances
  // For Phase 1 / MVP we bypass the RPC call and return a stub TVL
  // In production, fetch token reserves, multiply by oracle price
  const tvlUsd = await estimateTvl(chain, poolAddr, t0, t1);
  if (tvlUsd < 50000) {
    return { passed: false, tvlUsd };
  }

  // Pass filter
  return { passed: true, tvlUsd };
}

async function estimateTvl(chain: string, poolAddr: string, t0: string, t1: string): Promise<number> {
  try {
    const chainConfig = getChainConfig(chain);
    const ethQuote = await priceService.getEthUsd(chain);
    if (!ethQuote || ethQuote.confidence === 'low' || ethQuote.degraded) {
      return 0;
    }

    const client = createPublicClient({
      transport: http(chainConfig.httpRpc)
    });
    const wrappedNative = chainConfig.weth.toLowerCase();
    const reserveToken = t0.toLowerCase() === wrappedNative
      ? t0
      : t1.toLowerCase() === wrappedNative
        ? t1
        : undefined;
    if (!reserveToken) {
      return 0;
    }

    const balance = await client.readContract({
      address: reserveToken as `0x${string}`,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [poolAddr as `0x${string}`]
    });

    return Number(formatEther(balance)) * ethQuote.price * 2;
  } catch (err) {
    log.error({ chain, poolAddr, err: err instanceof Error ? err.message : err }, 'Liquidity filter TVL estimation failed');
    return 0;
  }
}
