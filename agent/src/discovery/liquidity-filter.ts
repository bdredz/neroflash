import { createPublicClient, http, erc20Abi } from 'viem';
import { base, arbitrum, zksync } from 'viem/chains';
import logger from '../logger';

const log = logger.child({ component: 'liquidity-filter' });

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
  const httpRpc = process.env.BASE_HTTP_RPC;
  if (!httpRpc) return 51000; // Stub

  try {
    const client = createPublicClient({ chain: base, transport: http(httpRpc) });
    // Check WETH balance as proxy
    let bal = 0n;
    if (t0 === KNOWN_TOKENS_BASE[0]) {
      bal = await client.readContract({ address: t0 as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [poolAddr as `0x${string}`] });
    } else if (t1 === KNOWN_TOKENS_BASE[0]) {
      bal = await client.readContract({ address: t1 as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [poolAddr as `0x${string}`] });
    }
    
    // Convert wei to ether roughly * 3000 (ETH price)
    const reserveEth = Number(bal) / 1e18;
    return reserveEth * 3000 * 2; // Approximate pool size
  } catch (err) {
    log.error({ chain, poolAddr, err: err instanceof Error ? err.message : err }, 'Liquidity filter TVL estimation failed');
    return 0;
  }
}
