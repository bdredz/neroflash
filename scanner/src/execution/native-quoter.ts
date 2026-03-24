import {
  createPublicClient,
  http,
  type Address,
  type PublicClient,
} from 'viem';
import type { ChainConfig, DexConfig, NativeQuote } from 'neroflash-shared';
import { DEXES } from 'neroflash-shared';

// --- Quoter ABIs (minimal, just the functions we need) ---

// Uniswap V3 QuoterV2 / Aerodrome Slipstream Quoter
// quoteExactInputSingle(QuoteExactInputSingleParams) → (amountOut, sqrtPriceX96After, initializedTicksCrossed, gasEstimate)
const UNIV3_QUOTER_ABI = [
  {
    inputs: [
      {
        components: [
          { name: 'tokenIn', type: 'address' },
          { name: 'tokenOut', type: 'address' },
          { name: 'amountIn', type: 'uint256' },
          { name: 'fee', type: 'uint24' },
          { name: 'sqrtPriceLimitX96', type: 'uint160' },
        ],
        name: 'params',
        type: 'tuple',
      },
    ],
    name: 'quoteExactInputSingle',
    outputs: [
      { name: 'amountOut', type: 'uint256' },
      { name: 'sqrtPriceX96After', type: 'uint160' },
      { name: 'initializedTicksCrossed', type: 'uint32' },
      { name: 'gasEstimate', type: 'uint256' },
    ],
    stateMutability: 'nonpayable',
    type: 'function',
  },
] as const;

// Camelot / Algebra Quoter (different signature — no fee param, returns fee)
const ALGEBRA_QUOTER_ABI = [
  {
    inputs: [
      { name: 'tokenIn', type: 'address' },
      { name: 'tokenOut', type: 'address' },
      { name: 'amountIn', type: 'uint256' },
      { name: 'limitSqrtPrice', type: 'uint160' },
    ],
    name: 'quoteExactInputSingle',
    outputs: [
      { name: 'amountOut', type: 'uint256' },
      { name: 'fee', type: 'uint16' },
    ],
    stateMutability: 'nonpayable',
    type: 'function',
  },
] as const;

// --- Client cache ---
const clientCache = new Map<string, PublicClient>();

function getClient(chain: ChainConfig): PublicClient {
  const existing = clientCache.get(chain.name);
  if (existing) return existing;
  const client = createPublicClient({ transport: http(chain.httpRpc) });
  clientCache.set(chain.name, client);
  return client;
}

// --- DEX family → quoter type mapping ---
type QuoterFamily = 'univ3' | 'algebra';

function getQuoterFamily(dexType: DexConfig['type']): QuoterFamily {
  switch (dexType) {
    case 'v3':
    case 'slipstream':
      return 'univ3';
    case 'camelot':
      return 'algebra';
    default:
      throw new Error(`[native-quoter] No quoter family for DEX type: ${dexType}`);
  }
}

// --- Find DEX config by router address and chain ---
function findDexConfig(routerAddress: string, chainId: number): DexConfig | undefined {
  return DEXES.find(
    d => d.routerAddress.toLowerCase() === routerAddress.toLowerCase() && d.chainId === chainId
  );
}

// --- Quote a single step ---
export async function quoteStep(
  chain: ChainConfig,
  tokenIn: string,
  tokenOut: string,
  amountIn: bigint,
  fee: number,
  routerAddress: string,
): Promise<NativeQuote> {
  const dex = findDexConfig(routerAddress, chain.chainId);
  if (!dex) {
    throw new Error(`[native-quoter] No DEX config for router ${routerAddress} on chain ${chain.chainId}`);
  }
  if (!dex.quoterAddress) {
    throw new Error(`[native-quoter] No quoter address configured for ${dex.name}`);
  }

  const client = getClient(chain);
  const family = getQuoterFamily(dex.type);
  const startMs = Date.now();

  if (family === 'univ3') {
    const result = await client.simulateContract({
      address: dex.quoterAddress as Address,
      abi: UNIV3_QUOTER_ABI,
      functionName: 'quoteExactInputSingle',
      args: [{
        tokenIn: tokenIn as Address,
        tokenOut: tokenOut as Address,
        amountIn,
        fee,
        sqrtPriceLimitX96: 0n,
      }],
    });

    const [amountOut] = result.result as unknown as [bigint, bigint, number, bigint];
    const blockNumber = await client.getBlockNumber();

    return {
      amountIn,
      amountOutQuoted: amountOut,
      quoteSource: dex.type === 'slipstream' ? 'aerodrome_cl_quoter' : 'uniswap_v3_quoter',
      quoteLatencyMs: Date.now() - startMs,
      quoteBlock: blockNumber,
      quoterAddress: dex.quoterAddress,
    };
  } else {
    // Algebra / Camelot
    const result = await client.simulateContract({
      address: dex.quoterAddress as Address,
      abi: ALGEBRA_QUOTER_ABI,
      functionName: 'quoteExactInputSingle',
      args: [
        tokenIn as Address,
        tokenOut as Address,
        amountIn,
        0n, // limitSqrtPrice = 0 means no limit
      ],
    });

    const [amountOut] = result.result as unknown as [bigint, number];
    const blockNumber = await client.getBlockNumber();

    return {
      amountIn,
      amountOutQuoted: amountOut,
      quoteSource: 'camelot_algebra_quoter',
      quoteLatencyMs: Date.now() - startMs,
      quoteBlock: blockNumber,
      quoterAddress: dex.quoterAddress,
    };
  }
}

// --- Quote all steps for a route ---
export async function quoteRoute(
  chain: ChainConfig,
  route: { steps: Array<{ tokenIn: string; tokenOut: string; fee: number; router: string }>; inputAmount: bigint },
): Promise<NativeQuote[]> {
  const quotes: NativeQuote[] = [];
  let currentAmountIn = route.inputAmount;

  for (const step of route.steps) {
    const quote = await quoteStep(
      chain,
      step.tokenIn,
      step.tokenOut,
      currentAmountIn,
      step.fee,
      step.router,
    );
    quotes.push(quote);
    currentAmountIn = quote.amountOutQuoted;
  }

  return quotes;
}

// --- Get current block number for same-state validation ---
export async function getCurrentBlock(chain: ChainConfig): Promise<bigint> {
  const client = getClient(chain);
  return client.getBlockNumber();
}
