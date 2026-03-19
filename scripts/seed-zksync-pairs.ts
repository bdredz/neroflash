import 'dotenv/config';
import { initDatabase, insertPair, getDb } from 'neroflash-shared';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const HTTP_RPC = process.env.ALCHEMY_ZKSYNC_HTTP || 'https://mainnet.era.zksync.io';

const TOKENS: Record<string, string> = {
  WETH: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91',
  USDC: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4',
  'USDC.e': '0x3355df6d4c9c3035724fd0e3914de96a5a83aaf4',
  USDT: '0x493257fD37EDB34451f62EDf8D2a0C418852bA4C',
  WBTC: '0xBBeB516fb02a01611cBBE0453Fe3c580D7281011',
};

interface DexInfo {
  name: string;
  factory: string;
  pairSelector: string; // 4-byte function selector for getPool/getPair
}

// DEXes whose factories support getPair(address,address) = 0xe6a43905
const QUERYABLE_DEXES: DexInfo[] = [
  { name: 'PancakeSwap V2 (ZKsync)', factory: '0xd03D8D566183F0086d8D09A84E1e30b58Dd5619d', pairSelector: '0xe6a43905' },
  { name: 'SpaceFi', factory: '0x0700fb51560CfC8F896B2c812499D17c5B0bf6A7', pairSelector: '0xe6a43905' },
];

// SyncSwap ClassicPoolFactory uses a non-standard interface (no getPair).
// Pool addresses discovered by scanning PoolCreated events from factory 0xf2DAd89...
// These are verified on-chain pool contracts with significant trading volume.
const SYNCSWAP_POOLS: Record<string, string> = {
  // key = sorted lowercase token addresses joined by ':'
  [`${TOKENS['USDC.e'].toLowerCase()}:${TOKENS.WETH.toLowerCase()}`]: '0x80115c708e12edd42e504c1cd52aea96c547c05c',
  [`${TOKENS.USDT.toLowerCase()}:${TOKENS.WETH.toLowerCase()}`]: '0xd3d91634cf4c04ad1b76ce2c06f7385a897f54d3',
  [`${TOKENS.WETH.toLowerCase()}:${TOKENS.WBTC.toLowerCase()}`]: '0xb3479139e07568ba954c8a14d5a8b3466e35533d',
  [`${TOKENS.USDT.toLowerCase()}:${TOKENS.WBTC.toLowerCase()}`]: '0xc029c9569c51d24af555106951078b5b4e11894a',
  [`${TOKENS['USDC.e'].toLowerCase()}:${TOKENS.WBTC.toLowerCase()}`]: '0xae931c65e7cc843bb46ae63cc9de54adbf2e647d',
  [`${TOKENS['USDC.e'].toLowerCase()}:${TOKENS.USDT.toLowerCase()}`]: '0x22ef53cbbfc56dc758bcd31110fb5e67c0b5a142',
  [`${TOKENS.USDC.toLowerCase()}:${TOKENS.WETH.toLowerCase()}`]: '0x7e30d17c78c42e715e58ec20dd703786549aa5f1',
  [`${TOKENS.USDC.toLowerCase()}:${TOKENS.WBTC.toLowerCase()}`]: '0x9873225cd66f1909055b72b06abc08346c2f649c',
};

function getSyncSwapPool(tokenA: string, tokenB: string): string | null {
  const sorted = [tokenA.toLowerCase(), tokenB.toLowerCase()].sort();
  return SYNCSWAP_POOLS[`${sorted[0]}:${sorted[1]}`] ?? null;
}

const ZERO_ADDR = '0x' + '0'.repeat(40);

// ---------------------------------------------------------------------------
// RPC helper
// ---------------------------------------------------------------------------

async function getPoolAddress(
  factory: string,
  selector: string,
  tokenA: string,
  tokenB: string,
): Promise<string | null> {
  const data =
    selector +
    tokenA.slice(2).toLowerCase().padStart(64, '0') +
    tokenB.slice(2).toLowerCase().padStart(64, '0');

  const resp = await fetch(HTTP_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: factory, data }, 'latest'],
    }),
  });

  const json = (await resp.json()) as { result?: string; error?: { message: string } };

  if (json.error) {
    // Factory might not support this call — not an error worth crashing for
    return null;
  }

  if (!json.result || json.result === '0x' || json.result === '0x' + '0'.repeat(64)) {
    return null;
  }

  const addr = '0x' + json.result.slice(26).toLowerCase();
  if (addr === ZERO_ADDR) return null;

  return addr;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  // --clean flag: wipe all existing ZKsync pairs before re-seeding
  if (process.argv.includes('--clean')) {
    initDatabase();
    const db = getDb();
    const deleted = db.prepare("DELETE FROM pairs WHERE chain = 'zksync'").run();
    console.log(`Cleaned ${deleted.changes} existing ZKsync pairs.`);
  } else {
    initDatabase();
  }

  const db = getDb();
  const tokenNames = Object.keys(TOKENS);
  let seeded = 0;
  let skippedDuplicates = 0;
  let skippedNoPool = 0;

  // For each token pair, try every combination of two DIFFERENT DEXes
  for (let i = 0; i < tokenNames.length; i++) {
    for (let j = i + 1; j < tokenNames.length; j++) {
      const nameA = tokenNames[i];
      const nameB = tokenNames[j];
      const tokenA = TOKENS[nameA];
      const tokenB = TOKENS[nameB];

      console.log(`\n--- ${nameA}/${nameB} ---`);

      // Resolve pool addresses for each DEX
      const poolsByDex: { dexName: string; pool: string }[] = [];

      // SyncSwap: hardcoded lookup (non-standard factory interface)
      const syncSwapPool = getSyncSwapPool(tokenA, tokenB);
      if (syncSwapPool) {
        poolsByDex.push({ dexName: 'SyncSwap', pool: syncSwapPool });
        console.log(`  SyncSwap: ${syncSwapPool}`);
      } else {
        console.log(`  SyncSwap: no pool`);
      }

      // Queryable DEXes: use factory getPair call
      for (const dex of QUERYABLE_DEXES) {
        const pool = await getPoolAddress(dex.factory, dex.pairSelector, tokenA, tokenB);
        if (pool) {
          poolsByDex.push({ dexName: dex.name, pool });
          console.log(`  ${dex.name}: ${pool}`);
        } else {
          console.log(`  ${dex.name}: no pool`);
        }
      }

      if (poolsByDex.length < 2) {
        console.log(`  -> Need at least 2 DEXes with pools, got ${poolsByDex.length}. Skipping.`);
        skippedNoPool++;
        continue;
      }

      // Generate cross-DEX pairs: every combination of two different DEXes
      for (let d1 = 0; d1 < poolsByDex.length; d1++) {
        for (let d2 = d1 + 1; d2 < poolsByDex.length; d2++) {
          const { dexName: dexAName, pool: poolA } = poolsByDex[d1];
          const { dexName: dexBName, pool: poolB } = poolsByDex[d2];

          // Dedup: check both pool addresses (case-insensitive)
          const existing = db
            .prepare(
              "SELECT id FROM pairs WHERE chain = 'zksync' AND LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?",
            )
            .get(poolA.toLowerCase(), poolB.toLowerCase()) as { id: number } | undefined;

          if (existing) {
            console.log(`  -> Already exists: ${dexAName} x ${dexBName} (pair #${existing.id})`);
            skippedDuplicates++;
            continue;
          }

          // Also check the reverse direction
          const existingReverse = db
            .prepare(
              "SELECT id FROM pairs WHERE chain = 'zksync' AND LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?",
            )
            .get(poolB.toLowerCase(), poolA.toLowerCase()) as { id: number } | undefined;

          if (existingReverse) {
            console.log(
              `  -> Already exists (reverse): ${dexBName} x ${dexAName} (pair #${existingReverse.id})`,
            );
            skippedDuplicates++;
            continue;
          }

          insertPair({
            chain: 'zksync',
            dexA: dexAName,
            dexB: dexBName,
            tokenIn: tokenA,
            tokenOut: tokenB,
            poolAAddr: poolA,
            poolBAddr: poolB,
            status: 'paper',
            tvlUsd: 0,
            createdAt: Math.floor(Date.now() / 1000),
          });
          seeded++;
          console.log(`  -> Seeded: ${dexAName} x ${dexBName} | ${poolA} <> ${poolB}`);
        }
      }
    }
  }

  console.log(`\n========================================`);
  console.log(`Done. Seeded ${seeded} cross-DEX ZKsync pairs.`);
  console.log(`Skipped ${skippedDuplicates} duplicates, ${skippedNoPool} token pairs with < 2 DEX pools.`);
  console.log(`========================================`);
}

void main();
