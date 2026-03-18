import { createPublicClient, webSocket, parseAbiItem } from 'viem';
import { base, arbitrum, zksync } from 'viem/chains';
import { insertPair } from 'neroflash-shared';
import logger from '../logger';
import { filterPool } from './liquidity-filter';

const log = logger.child({ component: 'factory-monitor' });

const FACTORIES: Record<string, { v2?: string; v3?: string }> = {
  base: {
    v2: '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6', // Aerodrome V2
    v3: '0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A'  // Aerodrome Slipstream
  },
  arbitrum: {
    v3: '0x1F98431c8aD98523631AE4a59f267346ea31F984'  // Uniswap V3
  },
  zksync: {
    v2: '0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb'  // SyncSwap
  }
};

const CHAIN_MAP = { base, arbitrum, zksync } as const;
const WS_RPC_KEYS: Record<string, string> = {
  base: 'ALCHEMY_BASE_WS',
  arbitrum: 'ALCHEMY_ARB_WS',
  zksync: 'ALCHEMY_ZKSYNC_WS'
};

const PAIR_CREATED_EVENT = parseAbiItem('event PairCreated(address indexed token0, address indexed token1, address pair, uint256)');
const POOL_CREATED_EVENT = parseAbiItem('event PoolCreated(address indexed token0, address indexed token1, uint24 fee, int24 tickSpacing, address pool)');

const MAX_RECONNECT_DELAY_MS = 60_000;
const INITIAL_RECONNECT_DELAY_MS = 2_000;

// Track liveness per chain — heartbeat check detects stale monitors
const lastEventTimestamp = new Map<string, number>();

export function getFactoryMonitorLastEvent(chain: string): number | undefined {
  return lastEventTimestamp.get(chain);
}

export async function startFactoryMonitors() {
  for (const [chainName, factories] of Object.entries(FACTORIES)) {
    const envKey = WS_RPC_KEYS[chainName];
    const wsRpc = envKey ? process.env[envKey] : undefined;
    if (!wsRpc) {
      log.warn({ envKey, chain: chainName }, 'Factory monitor disabled — env var not set');
      continue;
    }

    startChainMonitor(chainName, wsRpc, factories, 0);
  }
}

function startChainMonitor(
  chainName: string,
  wsRpc: string,
  factories: { v2?: string; v3?: string },
  reconnectAttempt: number
): void {
  try {
    const viemChain = CHAIN_MAP[chainName as keyof typeof CHAIN_MAP];
    const client = createPublicClient({
      chain: viemChain,
      transport: webSocket(wsRpc, { retryCount: 5 }),
    });

    if (factories.v2) {
      client.watchEvent({
        address: factories.v2 as `0x${string}`,
        event: PAIR_CREATED_EVENT,
        onLogs: async evtLogs => {
          lastEventTimestamp.set(chainName, Date.now());
          for (const evt of evtLogs) {
            try {
              const args = evt.args as { token0?: string; token1?: string; pair?: string };
              const { token0, token1, pair } = args;
              if (!token0 || !token1 || !pair) continue;
              await processNewPool(chainName, 'v2', token0, token1, pair);
            } catch (err) {
              log.error({ chain: chainName, version: 'v2', err: err instanceof Error ? err.message : err }, 'Error processing factory log');
            }
          }
        }
      });
    }

    if (factories.v3) {
      client.watchEvent({
        address: factories.v3 as `0x${string}`,
        event: POOL_CREATED_EVENT,
        onLogs: async evtLogs => {
          lastEventTimestamp.set(chainName, Date.now());
          for (const evt of evtLogs) {
            try {
              const args = evt.args as { token0?: string; token1?: string; pool?: string };
              const { token0, token1, pool } = args;
              if (!token0 || !token1 || !pool) continue;
              await processNewPool(chainName, 'v3', token0, token1, pool);
            } catch (err) {
              log.error({ chain: chainName, version: 'v3', err: err instanceof Error ? err.message : err }, 'Error processing factory log');
            }
          }
        }
      });
    }

    if (reconnectAttempt > 0) {
      log.info({ chain: chainName, attempt: reconnectAttempt }, 'Factory monitor reconnected');
    } else {
      log.info({ chain: chainName }, 'Factory monitor started');
    }
  } catch (err) {
    const delay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * Math.pow(2, reconnectAttempt),
      MAX_RECONNECT_DELAY_MS
    );
    log.error(
      { chain: chainName, attempt: reconnectAttempt, delayMs: delay, err: err instanceof Error ? err.message : err },
      'Failed to start factory monitor — retrying'
    );
    setTimeout(() => {
      startChainMonitor(chainName, wsRpc, factories, reconnectAttempt + 1);
    }, delay);
  }
}

async function processNewPool(chain: string, dexType: 'v2'|'v3', token0: string, token1: string, poolAddr: string) {
  // Check TVL & liquidity
  const filterResult = await filterPool(chain, poolAddr, dexType, token0, token1);
  if (!filterResult.passed) return;

  const dexName = chain === 'base' ? `aerodrome-${dexType}` :
                  chain === 'arbitrum' ? (dexType === 'v3' ? 'uniswap-v3' : 'camelot') :
                  chain === 'zksync' ? 'syncswap' : `unknown-${dexType}`;

  // Save as discovered
  insertPair({
    chain,
    dexA: dexName,
    dexB: 'unknown', // To be matched by scanner
    tokenIn: token0,
    tokenOut: token1,
    poolAAddr: poolAddr,
    poolBAddr: '',
    status: 'discovered',
    tvlUsd: filterResult.tvlUsd,
    createdAt: Math.floor(Date.now() / 1000)
  });
  log.info({ chain, token0, token1, poolAddr }, 'Added new discovered pair');
}
