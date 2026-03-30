import { createPublicClient, webSocket, http, parseAbiItem, decodeEventLog, type Chain } from 'viem';
import { base, arbitrum, zksync } from 'viem/chains';
import { insertPair, getChainConfig, getSystemState, setSystemState } from 'neroflash-shared';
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
const MAX_LOG_BLOCK_RANGE = 2000n;

// Track liveness per chain — heartbeat check detects stale monitors
const lastEventTimestamp = new Map<string, number>();

export function getFactoryMonitorLastEvent(chain: string): number | undefined {
  return lastEventTimestamp.get(chain);
}

// --- Shutdown / restart support ---
let factoryMonitorsStopped = false;
const activeWsClients: { chain: string; transport: any }[] = [];
const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function areFactoryMonitorsStopped(): boolean {
  return factoryMonitorsStopped;
}

export async function stopFactoryMonitors(): Promise<string[]> {
  factoryMonitorsStopped = true;
  setSystemState('alchemy_services_stopped', 'true');
  const stopped: string[] = [];

  // Clear polling timers
  for (const [chain, timer] of factoryPollTimers.entries()) {
    clearInterval(timer);
    stopped.push(`${chain} (polling)`);
    log.info({ chain }, 'Factory monitor polling stopped');
  }
  factoryPollTimers.clear();
  factoryLastBlock.clear();

  // Destroy WebSocket clients
  for (const { chain, transport } of activeWsClients) {
    try {
      if (transport?.close) await transport.close();
      else if (transport?.destroy) transport.destroy();
    } catch (err) {
      log.warn({ chain, err: err instanceof Error ? err.message : err }, 'Error closing factory monitor WS');
    }
    stopped.push(`${chain} (websocket)`);
    log.info({ chain }, 'Factory monitor WS stopped');
  }
  activeWsClients.length = 0;

  // Clear any pending reconnect timers
  for (const [chain, timer] of reconnectTimers.entries()) {
    clearTimeout(timer);
    log.info({ chain }, 'Factory monitor reconnect timer cancelled');
  }
  reconnectTimers.clear();

  log.info({ stopped }, 'All factory monitors stopped');
  return stopped;
}

export async function restartFactoryMonitors(): Promise<void> {
  factoryMonitorsStopped = false;
  setSystemState('alchemy_services_stopped', 'false');
  await startFactoryMonitors();
}

// --- Polling fallback for chains without eth_subscribe (e.g. ZKsync) ---
const factoryPollTimers = new Map<string, ReturnType<typeof setInterval>>();
const factoryLastBlock = new Map<string, bigint>();

function startPollingFactoryMonitor(
  chainName: string,
  httpRpc: string,
  viemChain: Chain,
  factories: { v2?: string; v3?: string }
): void {
  const client = createPublicClient({
    chain: viemChain,
    transport: http(httpRpc),
  });

  const poll = async () => {
    try {
      const currentBlock = await client.getBlockNumber();
      const fromBlock = factoryLastBlock.get(chainName);

      if (!fromBlock) {
        factoryLastBlock.set(chainName, currentBlock);
        return;
      }

      if (currentBlock <= fromBlock) return;

      const addresses: `0x${string}`[] = [];
      if (factories.v2) addresses.push(factories.v2 as `0x${string}`);
      if (factories.v3) addresses.push(factories.v3 as `0x${string}`);

      if (addresses.length === 0) return;

      const pollFromBlock = fromBlock + 1n;
      const maxToBlock = pollFromBlock + MAX_LOG_BLOCK_RANGE - 1n;
      const toBlock = currentBlock < maxToBlock ? currentBlock : maxToBlock;

      const logs = await client.getLogs({
        address: addresses,
        fromBlock: pollFromBlock,
        toBlock,
      });

      // Only advance to what we actually fetched
      factoryLastBlock.set(chainName, toBlock);

      for (const logEntry of logs) {
        try {
          const addr = logEntry.address.toLowerCase();
          const isV2 = factories.v2?.toLowerCase() === addr;

          if (isV2) {
            const decoded = decodeEventLog({
              abi: [PAIR_CREATED_EVENT],
              data: logEntry.data,
              topics: logEntry.topics,
            });
            const args = decoded.args as unknown as { token0: string; token1: string; pair: string };
            if (args.token0 && args.token1 && args.pair) {
              lastEventTimestamp.set(chainName, Date.now());
              await processNewPool(chainName, 'v2', args.token0, args.token1, args.pair);
            }
          } else {
            const decoded = decodeEventLog({
              abi: [POOL_CREATED_EVENT],
              data: logEntry.data,
              topics: logEntry.topics,
            });
            const args = decoded.args as unknown as { token0: string; token1: string; pool: string };
            if (args.token0 && args.token1 && args.pool) {
              lastEventTimestamp.set(chainName, Date.now());
              await processNewPool(chainName, 'v3', args.token0, args.token1, args.pool);
            }
          }
        } catch (err) {
          log.error({ chain: chainName, err: err instanceof Error ? err.message : err }, 'Error decoding polled factory log');
        }
      }
    } catch (err) {
      log.warn({ chain: chainName, err: err instanceof Error ? err.message : err }, 'Factory poll error');
    }
  };

  void poll();
  const timer = setInterval(() => void poll(), 15_000);
  factoryPollTimers.set(chainName, timer);
  log.info({ chain: chainName, mode: 'polling' }, 'Factory monitor started');
}

export async function startFactoryMonitors() {
  // Respect persisted shutdown state (survives ops-agent restarts)
  if (getSystemState('alchemy_services_stopped') === 'true') {
    factoryMonitorsStopped = true;
    log.info('Factory monitors skipped — alchemy_services_stopped=true. Use /startalchemy to resume.');
    return;
  }

  for (const [chainName, factories] of Object.entries(FACTORIES)) {
    const chainConfig = getChainConfig(chainName);
    if (!chainConfig.supportsSubscriptions) {
      // Polling chains don't need WS
      startChainMonitor(chainName, '', factories, 0);
      continue;
    }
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
  if (factoryMonitorsStopped) {
    log.info({ chain: chainName }, 'Factory monitors stopped — skipping start');
    return;
  }

  try {
    const viemChain = CHAIN_MAP[chainName as keyof typeof CHAIN_MAP];
    const chainConfig = getChainConfig(chainName);

    if (!chainConfig.supportsSubscriptions) {
      startPollingFactoryMonitor(chainName, chainConfig.httpRpc, viemChain, factories);
      if (reconnectAttempt > 0) {
        log.info({ chain: chainName, attempt: reconnectAttempt }, 'Factory monitor reconnected (polling)');
      }
      return;
    }

    const wsTransport = webSocket(wsRpc, { retryCount: 5 });
    const client = createPublicClient({
      chain: viemChain,
      transport: wsTransport,
    });
    activeWsClients.push({ chain: chainName, transport: (client as any).transport });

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
    const timer = setTimeout(() => {
      reconnectTimers.delete(chainName);
      startChainMonitor(chainName, wsRpc, factories, reconnectAttempt + 1);
    }, delay);
    reconnectTimers.set(chainName, timer);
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
