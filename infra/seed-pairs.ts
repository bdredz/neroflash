/**
 * Seed script — inserts known high-volume cross-DEX arb pairs into the DB.
 * Uses on-chain factory queries (UniV3) + verified pool addresses (Aerodrome, Camelot).
 * Run: npx tsx infra/seed-pairs.ts
 */
import 'dotenv/config';
import { createPublicClient, http, parseAbi } from 'viem';
import { base, arbitrum, zkSync } from 'viem/chains';
import Database from 'better-sqlite3';

const DB_PATH = process.env.DB_PATH || './data/neroflash.db';
const db = new Database(DB_PATH);

const uniV3FactoryAbi = parseAbi([
  'function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)',
]);

const clients = {
  base: createPublicClient({ chain: base, transport: http(process.env.ALCHEMY_BASE_HTTP || 'https://mainnet.base.org') }),
  arbitrum: createPublicClient({ chain: arbitrum, transport: http(process.env.ALCHEMY_ARB_HTTP || 'https://arb1.arbitrum.io/rpc') }),
  zksync: createPublicClient({ chain: zkSync, transport: http(process.env.ALCHEMY_ZKSYNC_HTTP || 'https://mainnet.era.zksync.io') }),
};

const ZERO = '0x0000000000000000000000000000000000000000';

// ── Tokens ──
const T = {
  base: {
    WETH: '0x4200000000000000000000000000000000000006',
    USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    USDbC: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA',
    DAI: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb',
    cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  },
  arb: {
    WETH: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    USDCe: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8',
    USDT: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
    DAI: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1',
  },
  zk: {
    WETH: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91',
    USDC: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4',
  },
};

// ── Verified Aerodrome pools (queried via getPool(addr,addr,bool=false)) ──
const AERO_POOLS: Record<string, string> = {
  // WETH/USDC volatile
  [`${T.base.WETH}-${T.base.USDC}`]: '0xcDAC0d6c6C59727a65F871236188350531885C43',
};

// ── Verified Camelot V3 pools (Algebra-based, no fee tiers) ──
const CAMELOT_POOLS: Record<string, string> = {
  // WETH/USDC.e (Camelot's main WETH/stablecoin pool)
  [`${T.arb.WETH}-${T.arb.USDCe}`]: '0xB1026b8e7276e7AC75410F1fcbbe21796e8f7526',
  // WETH/USDT
  [`${T.arb.WETH}-${T.arb.USDT}`]: '0x97bca422Ec0Ee4f3EB2E1C0e28785bAF2F14e0b3',
};

// ── Factory: UniV3 ──
const UNI_FACTORIES = {
  base: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD' as `0x${string}`,
  arb: '0x1F98431c8aD98523631AE4a59f267346ea31F984' as `0x${string}`,
};

// ── SyncSwap factory ──
const SYNCSWAP_FACTORY = '0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb' as `0x${string}`;

// ── Insert helper ──
const insertStmt = db.prepare(`
  INSERT OR IGNORE INTO pairs (chain, dex_a, dex_b, token_in, token_out, pool_a_addr, pool_b_addr, status, tvl_usd, created_at)
  VALUES (@chain, @dex_a, @dex_b, @token_in, @token_out, @pool_a_addr, @pool_b_addr, 'paper', 100000, @created_at)
`);

function insert(chain: string, dexA: string, dexB: string, tokenIn: string, tokenOut: string, poolA: string, poolB: string): boolean {
  if (!poolA || !poolB || poolA === ZERO || poolB === ZERO) return false;
  insertStmt.run({ chain, dex_a: dexA, dex_b: dexB, token_in: tokenIn, token_out: tokenOut, pool_a_addr: poolA, pool_b_addr: poolB, created_at: Math.floor(Date.now() / 1000) });
  console.log(`  ✅ ${chain} ${dexA} ↔ ${dexB} | ${poolA.slice(0, 10)}… ↔ ${poolB.slice(0, 10)}…`);
  return true;
}

async function getUniPool(chain: 'base' | 'arb', tokenA: string, tokenB: string, fee: number): Promise<string> {
  try {
    const client = chain === 'base' ? clients.base : clients.arbitrum;
    const pool = await client.readContract({
      address: UNI_FACTORIES[chain],
      abi: uniV3FactoryAbi,
      functionName: 'getPool',
      args: [tokenA as `0x${string}`, tokenB as `0x${string}`, fee],
    });
    return (pool as string) === ZERO ? '' : (pool as string);
  } catch { return ''; }
}

async function main(): Promise<void> {
  let seeded = 0;
  const now = Math.floor(Date.now() / 1000);

  // ═══════════════════════════════════════════════
  // BASE: Aerodrome ↔ Uniswap V3
  // ═══════════════════════════════════════════════
  console.log('\n=== BASE: Aerodrome ↔ UniV3 ===');

  const aeroWethUsdc = AERO_POOLS[`${T.base.WETH}-${T.base.USDC}`];

  // Pair the single Aerodrome WETH/USDC pool against each UniV3 fee tier
  for (const fee of [100, 500, 3000, 10000]) {
    const uniPool = await getUniPool('base', T.base.WETH, T.base.USDC, fee);
    if (uniPool && insert('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', T.base.WETH, T.base.USDC, aeroWethUsdc, uniPool)) seeded++;
  }

  // Also seed UniV3-only cross-fee-tier arbs (Base WETH/USDC)
  console.log('\n=== BASE: UniV3 cross-fee-tier ===');
  const basePools: { fee: number; addr: string }[] = [];
  for (const fee of [100, 500, 3000, 10000]) {
    const addr = await getUniPool('base', T.base.WETH, T.base.USDC, fee);
    if (addr) basePools.push({ fee, addr });
  }
  for (let i = 0; i < basePools.length; i++) {
    for (let j = i + 1; j < basePools.length; j++) {
      if (insert('base', 'Uniswap V3 (Base)', 'Uniswap V3 (Base)', T.base.WETH, T.base.USDC, basePools[i].addr, basePools[j].addr)) seeded++;
    }
  }

  // Base cbBTC/WETH cross-fee
  console.log('\n=== BASE: cbBTC/WETH ===');
  for (const fee of [500, 3000]) {
    const uniPool = await getUniPool('base', T.base.cbBTC, T.base.WETH, fee);
    if (uniPool) {
      // Aerodrome cbBTC/WETH — query on-chain
      try {
        const aeroPool = await clients.base.readContract({
          address: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da' as `0x${string}`,
          abi: parseAbi(['function getPool(address,address,bool) view returns (address)']),
          functionName: 'getPool',
          args: [T.base.cbBTC as `0x${string}`, T.base.WETH as `0x${string}`, false],
        }) as string;
        if (aeroPool && aeroPool !== ZERO && insert('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', T.base.cbBTC, T.base.WETH, aeroPool, uniPool)) seeded++;
      } catch {}
    }
  }

  // ═══════════════════════════════════════════════
  // ARBITRUM: UniV3 ↔ Camelot V3
  // ═══════════════════════════════════════════════
  console.log('\n=== ARBITRUM: UniV3 ↔ Camelot ===');

  // WETH/USDC.e (Camelot's primary pool uses USDC.e not native USDC)
  const camelotWethUsdce = CAMELOT_POOLS[`${T.arb.WETH}-${T.arb.USDCe}`];
  if (camelotWethUsdce) {
    for (const fee of [500, 3000, 10000]) {
      const uniPool = await getUniPool('arb', T.arb.WETH, T.arb.USDCe, fee);
      if (uniPool && insert('arbitrum', 'Uniswap V3 (Arbitrum)', 'Camelot V3', T.arb.WETH, T.arb.USDCe, uniPool, camelotWethUsdce)) seeded++;
    }
  }

  // WETH/USDT
  const camelotWethUsdt = CAMELOT_POOLS[`${T.arb.WETH}-${T.arb.USDT}`];
  if (camelotWethUsdt) {
    for (const fee of [500, 3000]) {
      const uniPool = await getUniPool('arb', T.arb.WETH, T.arb.USDT, fee);
      if (uniPool && insert('arbitrum', 'Uniswap V3 (Arbitrum)', 'Camelot V3', T.arb.WETH, T.arb.USDT, uniPool, camelotWethUsdt)) seeded++;
    }
  }

  // ARB UniV3 cross-fee-tier: WETH/USDC (native)
  console.log('\n=== ARBITRUM: UniV3 cross-fee-tier ===');
  const arbPools: { fee: number; addr: string }[] = [];
  for (const fee of [100, 500, 3000, 10000]) {
    const addr = await getUniPool('arb', T.arb.WETH, T.arb.USDC, fee);
    if (addr) arbPools.push({ fee, addr });
  }
  for (let i = 0; i < arbPools.length; i++) {
    for (let j = i + 1; j < arbPools.length; j++) {
      if (insert('arbitrum', 'Uniswap V3 (Arbitrum)', 'Uniswap V3 (Arbitrum)', T.arb.WETH, T.arb.USDC, arbPools[i].addr, arbPools[j].addr)) seeded++;
    }
  }

  // ARB UniV3 cross-fee-tier: WETH/USDT
  const arbUsdtPools: { fee: number; addr: string }[] = [];
  for (const fee of [100, 500, 3000]) {
    const addr = await getUniPool('arb', T.arb.WETH, T.arb.USDT, fee);
    if (addr) arbUsdtPools.push({ fee, addr });
  }
  for (let i = 0; i < arbUsdtPools.length; i++) {
    for (let j = i + 1; j < arbUsdtPools.length; j++) {
      if (insert('arbitrum', 'Uniswap V3 (Arbitrum)', 'Uniswap V3 (Arbitrum)', T.arb.WETH, T.arb.USDT, arbUsdtPools[i].addr, arbUsdtPools[j].addr)) seeded++;
    }
  }

  // ═══════════════════════════════════════════════
  // ZKSYNC: SyncSwap pairs (single DEX for now)
  // ═══════════════════════════════════════════════
  console.log('\n=== ZKSYNC ===');
  // ZKsync currently only has SyncSwap configured — need Mute.io/SpaceFi factory
  // addresses to enable cross-DEX arb. Logging for visibility.
  try {
    const pool = await clients.zksync.readContract({
      address: SYNCSWAP_FACTORY,
      abi: parseAbi(['function getPool(address,address) view returns (address)']),
      functionName: 'getPool',
      args: [T.zk.WETH as `0x${string}`, T.zk.USDC as `0x${string}`],
    }) as string;
    console.log(`  SyncSwap WETH/USDC: ${pool} (needs 2nd DEX for arb pair)`);
  } catch {}

  console.log(`\n✅ Seeded ${seeded} pairs total.`);
  const count = db.prepare('SELECT COUNT(*) as c FROM pairs').get() as { c: number };
  console.log(`DB now has ${count.c} pairs.`);
  db.close();
}

main().catch((err) => { console.error('Seed failed:', err); process.exit(1); });
