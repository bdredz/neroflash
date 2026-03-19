require("dotenv/config");
const { initDatabase, insertPair, getDb } = require("neroflash-shared");

// Known active SyncSwap V2-style pools on ZKsync Era
// Discovered from on-chain Sync event analysis
const PAIRS_TO_SEED = [
  // Multiple USDC.e/WETH pools — different DEXes on ZKsync, prime arb targets
  {
    poolA: "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
    poolB: "0xd0ce094412898760c2a5e37abec39b0e785b45ae",
    token0: "0x3355df6d4c9c3035724fd0e3914de96a5a83aaf4", // USDC.e
    token1: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91", // WETH
    label: "USDC.e/WETH (SyncSwap Classic vs Pool 2)"
  },
  {
    poolA: "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
    poolB: "0x7642e38867860d4512fcce1116e2fb539c5cdd21",
    token0: "0x3355df6d4c9c3035724fd0e3914de96a5a83aaf4",
    token1: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
    label: "USDC.e/WETH (SyncSwap Classic vs Pool 3)"
  },
  {
    poolA: "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
    poolB: "0x406501c05959e341efed908634ef71174f0b3f4a",
    token0: "0x3355df6d4c9c3035724fd0e3914de96a5a83aaf4",
    token1: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
    label: "USDC.e/WETH (SyncSwap Classic vs Pool 4)"
  },
  {
    poolA: "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
    poolB: "0xba137f17b86c37e1bdfac69ea135a260c8452082",
    token0: "0x3355df6d4c9c3035724fd0e3914de96a5a83aaf4",
    token1: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
    label: "USDC.e/WETH (SyncSwap Classic vs Pool 5)"
  },
  // USDT/WETH
  {
    poolA: "0xa6e443251d6b4ecd0bf7665834838ca8b4280a13",
    poolB: "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
    token0: "0x493257fD37EDB34451f62EDf8D2a0C418852bA4C", // USDT
    token1: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91", // WETH
    label: "USDT/WETH vs USDC.e/WETH"
  },
  // ZK/WETH
  {
    poolA: "0x9ee3178701d91cc7b01d5b2d2cae65ccb29b3de4",
    poolB: "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
    token0: "0x5A7d6b2F92C77FAD6CCaBD7EE0624E64907Eaf3E", // ZK
    token1: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91", // WETH
    label: "ZK/WETH vs USDC.e/WETH"
  }
];

async function main() {
  initDatabase();
  const db = getDb();
  let seeded = 0;

  for (const pair of PAIRS_TO_SEED) {
    const keyA = pair.poolA.toLowerCase();
    const keyB = pair.poolB.toLowerCase();

    // Check if this exact pair already exists
    const existing = db.prepare(
      "SELECT id FROM pairs WHERE chain = 'zksync' AND LOWER(pool_a_addr) = ? AND LOWER(pool_b_addr) = ?"
    ).get(keyA, keyB);

    if (existing) {
      console.log("Already exists: " + pair.label);
      continue;
    }

    insertPair({
      chain: "zksync",
      dexA: "SyncSwap",
      dexB: "SyncSwap",
      tokenIn: pair.token0,
      tokenOut: pair.token1,
      poolAAddr: pair.poolA,
      poolBAddr: pair.poolB,
      status: "paper",
      tvlUsd: 0,
      createdAt: Math.floor(Date.now() / 1000)
    });
    seeded++;
    console.log("Seeded: " + pair.label);
  }

  // Show final state
  const total = db.prepare("SELECT COUNT(*) as cnt FROM pairs WHERE chain = 'zksync'").get();
  console.log("\nDone. Seeded " + seeded + " new pairs. Total ZKsync pairs: " + total.cnt);
}

main();
