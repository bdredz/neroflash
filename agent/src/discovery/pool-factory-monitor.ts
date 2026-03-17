import { createPublicClient, webSocket, parseAbiItem } from 'viem';
import { base, arbitrum, zksync } from 'viem/chains';
import { insertPair } from 'neroflash-shared';
import { filterPool } from './liquidity-filter';

const FACTORIES = {
  base: {
    v2: '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6', // Aerodrome V2
    v3: '0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A'  // Aerodrome Slipstream
  }
};

const PAIR_CREATED_EVENT = parseAbiItem('event PairCreated(address indexed token0, address indexed token1, address pair, uint256)');
const POOL_CREATED_EVENT = parseAbiItem('event PoolCreated(address indexed token0, address indexed token1, uint24 fee, int24 tickSpacing, address pool)');

export async function startFactoryMonitors() {
  const wsRpc = process.env.BASE_WS_RPC;
  if (!wsRpc) {
    console.warn('BASE_WS_RPC not set. Factory monitor disabled.');
    return;
  }

  const client = createPublicClient({
    chain: base,
    transport: webSocket(wsRpc),
  });

  // Watch V2 pairs
  client.watchEvent({
    address: FACTORIES.base.v2 as `0x${string}`,
    event: PAIR_CREATED_EVENT,
    onLogs: async logs => {
      for (const log of logs) {
        const args = log.args as { token0?: string; token1?: string; pair?: string };
        const { token0, token1, pair } = args;
        if (!token0 || !token1 || !pair) continue;
        await processNewPool('base', 'v2', token0, token1, pair);
      }
    }
  });

  // Watch V3 pools
  client.watchEvent({
    address: FACTORIES.base.v3 as `0x${string}`,
    event: POOL_CREATED_EVENT,
    onLogs: async logs => {
      for (const log of logs) {
        const args = log.args as { token0?: string; token1?: string; pool?: string };
        const { token0, token1, pool } = args;
        if (!token0 || !token1 || !pool) continue;
        await processNewPool('base', 'v3', token0, token1, pool);
      }
    }
  });

  console.log('Factory monitor started for Base');
}

async function processNewPool(chain: string, dexType: 'v2'|'v3', token0: string, token1: string, poolAddr: string) {
  // Check TVL & liquidity
  const filterResult = await filterPool(chain, poolAddr, dexType, token0, token1);
  if (!filterResult.passed) return;

  // Save as discovered
  insertPair({
    chain,
    dexA: `aerodrome-${dexType}`,
    dexB: 'unknown', // To be matched by scanner
    tokenIn: token0,
    tokenOut: token1,
    poolAAddr: poolAddr,
    poolBAddr: '', 
    status: 'discovered',
    tvlUsd: filterResult.tvlUsd,
    createdAt: Math.floor(Date.now() / 1000)
  });
  console.log(`[FactoryMonitor] Added new discovered pair: ${token0}/${token1} at ${poolAddr}`);
}
