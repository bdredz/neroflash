/**
 * Seed script — inserts known high-volume cross-DEX arb pairs into the DB.
 * Run once: npx tsx infra/seed-pairs.ts
 *
 * Each pair represents an arb opportunity between two DEXes for the same token pair.
 * Pool addresses are queried on-chain from factory contracts.
 */
import 'dotenv/config';
import { createPublicClient, http, parseAbi } from 'viem';
import { base, arbitrum, zkSync } from 'viem/chains';
import Database from 'better-sqlite3';

const DB_PATH = process.env.DB_PATH || './data/neroflash.db';
const db = new Database(DB_PATH);

// ── Factory ABIs ──
const uniV3FactoryAbi = parseAbi([
  'function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)',
]);

const aerodromeFactoryAbi = parseAbi([
  'function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address pool)',
]);

const syncSwapFactoryAbi = parseAbi([
  'function getPool(address tokenA, address tokenB) view returns (address pool)',
]);

// ── Clients ──
const clients = {
  base: createPublicClient({ chain: base, transport: http(process.env.ALCHEMY_BASE_HTTP || 'https://mainnet.base.org') }),
  arbitrum: createPublicClient({ chain: arbitrum, transport: http(process.env.ALCHEMY_ARB_HTTP || 'https://arb1.arbitrum.io/rpc') }),
  zksync: createPublicClient({ chain: zkSync, transport: http(process.env.ALCHEMY_ZKSYNC_HTTP || 'https://mainnet.era.zksync.io') }),
};

// ── Known token addresses ──
const tokens = {
  base: {
    WETH: '0x4200000000000000000000000000000000000006' as `0x${string}`,
    USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as `0x${string}`,
    USDbC: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA' as `0x${string}`,
    DAI: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb' as `0x${string}`,
    cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' as `0x${string}`,
  },
  arbitrum: {
    WETH: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' as `0x${string}`,
    USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' as `0x${string}`,
    USDT: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' as `0x${string}`,
    DAI: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1' as `0x${string}`,
  },
  zksync: {
    WETH: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91' as `0x${string}`,
    USDC: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4' as `0x${string}`,
  },
};

// ── Factory addresses ──
const factories = {
  aerodromeSlipstream: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da' as `0x${string}`,
  uniV3Base: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD' as `0x${string}`,
  uniV3Arb: '0x1F98431c8aD98523631AE4a59f267346ea31F984' as `0x${string}`,
  camelotV3: '0x6Dd3FB9653B10e806650F107C3B5A0a6fF974F65' as `0x${string}`,
  syncSwap: '0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb' as `0x${string}`,
};

const ZERO = '0x0000000000000000000000000000000000000000';

// ── Pool lookup helpers ──
async function getUniV3Pool(
  client: typeof clients.base,
  factory: `0x${string}`,
  tokenA: `0x${string}`,
  tokenB: `0x${string}`,
  fee: number,
): Promise<string> {
  try {
    const pool = await client.readContract({
      address: factory,
      abi: uniV3FactoryAbi,
      functionName: 'getPool',
      args: [tokenA, tokenB, fee],
    });
    return pool as string;
  } catch {
    return ZERO;
  }
}

async function getAerodromePool(
  tokenA: `0x${string}`,
  tokenB: `0x${string}`,
  tickSpacing: number,
): Promise<string> {
  try {
    const pool = await clients.base.readContract({
      address: factories.aerodromeSlipstream,
      abi: aerodromeFactoryAbi,
      functionName: 'getPool',
      args: [tokenA, tokenB, tickSpacing],
    });
    return pool as string;
  } catch {
    return ZERO;
  }
}

async function getSyncSwapPool(
  tokenA: `0x${string}`,
  tokenB: `0x${string}`,
): Promise<string> {
  try {
    const pool = await clients.zksync.readContract({
      address: factories.syncSwap,
      abi: syncSwapFactoryAbi,
      functionName: 'getPool',
      args: [tokenA, tokenB],
    });
    return pool as string;
  } catch {
    return ZERO;
  }
}

// ── Insert helper ──
const insertStmt = db.prepare(`
  INSERT OR IGNORE INTO pairs (chain, dex_a, dex_b, token_in, token_out, pool_a_addr, pool_b_addr, status, tvl_usd, created_at)
  VALUES (@chain, @dex_a, @dex_b, @token_in, @token_out, @pool_a_addr, @pool_b_addr, 'paper', 100000, @created_at)
`);

function insertPair(chain: string, dexA: string, dexB: string, tokenIn: string, tokenOut: string, poolA: string, poolB: string): boolean {
  if (poolA === ZERO || poolB === ZERO || !poolA || !poolB) {
    console.log(`  SKIP: ${dexA} ↔ ${dexB} — pool not found`);
    return false;
  }
  insertStmt.run({
    chain,
    dex_a: dexA,
    dex_b: dexB,
    token_in: tokenIn,
    token_out: tokenOut,
    pool_a_addr: poolA,
    pool_b_addr: poolB,
    created_at: Math.floor(Date.now() / 1000),
  });
  console.log(`  ✅ ${dexA} ↔ ${dexB} (${poolA.slice(0, 10)}… ↔ ${poolB.slice(0, 10)}…)`);
  return true;
}

// ── Main ──
async function main(): Promise<void> {
  let seeded = 0;

  // ═══ BASE: Aerodrome Slipstream ↔ Uniswap V3 ═══
  console.log('\n=== BASE ===');

  // WETH/USDC — most common tick spacings
  for (const aeroTick of [1, 10, 50, 100, 200]) {
    for (const uniFee of [500, 3000, 10000]) {
      const poolA = await getAerodromePool(tokens.base.WETH, tokens.base.USDC, aeroTick);
      const poolB = await getUniV3Pool(clients.base, factories.uniV3Base, tokens.base.WETH, tokens.base.USDC, uniFee);
      if (poolA !== ZERO && poolB !== ZERO) {
        console.log(`  WETH/USDC: Aero tick=${aeroTick}, Uni fee=${uniFee}`);
        if (insertPair('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', tokens.base.WETH, tokens.base.USDC, poolA, poolB)) seeded++;
      }
    }
  }

  // WETH/USDbC
  for (const aeroTick of [1, 10, 50, 100, 200]) {
    for (const uniFee of [500, 3000, 10000]) {
      const poolA = await getAerodromePool(tokens.base.WETH, tokens.base.USDbC, aeroTick);
      const poolB = await getUniV3Pool(clients.base, factories.uniV3Base, tokens.base.WETH, tokens.base.USDbC, uniFee);
      if (poolA !== ZERO && poolB !== ZERO) {
        console.log(`  WETH/USDbC: Aero tick=${aeroTick}, Uni fee=${uniFee}`);
        if (insertPair('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', tokens.base.WETH, tokens.base.USDbC, poolA, poolB)) seeded++;
      }
    }
  }

  // WETH/DAI
  for (const aeroTick of [1, 10, 50, 100, 200]) {
    for (const uniFee of [500, 3000, 10000]) {
      const poolA = await getAerodromePool(tokens.base.WETH, tokens.base.DAI, aeroTick);
      const poolB = await getUniV3Pool(clients.base, factories.uniV3Base, tokens.base.WETH, tokens.base.DAI, uniFee);
      if (poolA !== ZERO && poolB !== ZERO) {
        console.log(`  WETH/DAI: Aero tick=${aeroTick}, Uni fee=${uniFee}`);
        if (insertPair('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', tokens.base.WETH, tokens.base.DAI, poolA, poolB)) seeded++;
      }
    }
  }

  // USDC/USDbC stablecoin arb
  for (const aeroTick of [1, 10, 50, 100]) {
    for (const uniFee of [100, 500]) {
      const poolA = await getAerodromePool(tokens.base.USDC, tokens.base.USDbC, aeroTick);
      const poolB = await getUniV3Pool(clients.base, factories.uniV3Base, tokens.base.USDC, tokens.base.USDbC, uniFee);
      if (poolA !== ZERO && poolB !== ZERO) {
        console.log(`  USDC/USDbC: Aero tick=${aeroTick}, Uni fee=${uniFee}`);
        if (insertPair('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', tokens.base.USDC, tokens.base.USDbC, poolA, poolB)) seeded++;
      }
    }
  }

  // cbBTC/WETH
  for (const aeroTick of [1, 10, 50, 100, 200]) {
    for (const uniFee of [500, 3000]) {
      const poolA = await getAerodromePool(tokens.base.cbBTC, tokens.base.WETH, aeroTick);
      const poolB = await getUniV3Pool(clients.base, factories.uniV3Base, tokens.base.cbBTC, tokens.base.WETH, uniFee);
      if (poolA !== ZERO && poolB !== ZERO) {
        console.log(`  cbBTC/WETH: Aero tick=${aeroTick}, Uni fee=${uniFee}`);
        if (insertPair('base', 'Aerodrome Slipstream', 'Uniswap V3 (Base)', tokens.base.cbBTC, tokens.base.WETH, poolA, poolB)) seeded++;
      }
    }
  }

  // ═══ ARBITRUM: Uniswap V3 ↔ Camelot V3 ═══
  console.log('\n=== ARBITRUM ===');

  // Camelot V3 uses same getPool signature as Uni V3 but with fee=0 (dynamic fee)
  const camelotFee = 0;

  for (const [name, tokenA, tokenB] of [
    ['WETH/USDC', tokens.arbitrum.WETH, tokens.arbitrum.USDC],
    ['WETH/USDT', tokens.arbitrum.WETH, tokens.arbitrum.USDT],
    ['USDC/USDT', tokens.arbitrum.USDC, tokens.arbitrum.USDT],
    ['WETH/DAI', tokens.arbitrum.WETH, tokens.arbitrum.DAI],
  ] as [string, `0x${string}`, `0x${string}`][]) {
    for (const uniFee of [500, 3000, 10000]) {
      const poolA = await getUniV3Pool(clients.arbitrum, factories.uniV3Arb, tokenA, tokenB, uniFee);
      // Camelot uses Algebra-style factory (no fee param)
      let poolB: string;
      try {
        poolB = await clients.arbitrum.readContract({
          address: factories.camelotV3,
          abi: parseAbi(['function poolByPair(address tokenA, address tokenB) view returns (address)']),
          functionName: 'poolByPair',
          args: [tokenA, tokenB],
        }) as string;
      } catch {
        poolB = ZERO;
      }

      if (poolA !== ZERO && poolB !== ZERO) {
        console.log(`  ${name}: Uni fee=${uniFee}`);
        if (insertPair('arbitrum', 'Uniswap V3 (Arbitrum)', 'Camelot V3', tokenA, tokenB, poolA, poolB)) seeded++;
      }
    }
  }

  // ═══ ZKSYNC: SyncSwap ↔ (if Mute.io or SpaceFi pools exist) ═══
  console.log('\n=== ZKSYNC ===');

  // SyncSwap WETH/USDC
  const zkPool = await getSyncSwapPool(tokens.zksync.WETH, tokens.zksync.USDC);
  if (zkPool !== ZERO) {
    console.log(`  SyncSwap WETH/USDC: ${zkPool}`);
    // ZKsync only has SyncSwap as configured DEX with real addresses
    // Can't create cross-DEX pair without a second DEX pool
    console.log('  NOTE: Only one configured DEX on ZKsync — need Mute.io or SpaceFi factory addresses for cross-DEX arb');
  }

  console.log(`\n✅ Seeded ${seeded} pairs total.`);

  const count = db.prepare('SELECT COUNT(*) as c FROM pairs').get() as { c: number };
  console.log(`DB now has ${count.c} pairs.`);
  db.close();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
