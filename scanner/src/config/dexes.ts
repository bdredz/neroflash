import "dotenv/config";
import {
  parseAbiItem,
  zeroAddress,
  type AbiEvent
} from "viem";
import type { DexConfig as SharedDexConfig } from "neroflash-shared";

type EventKind = "sync" | "swap";
type MonitorModel = "v2" | "v3" | "traderjoe";

export type DexConfig = SharedDexConfig & {
  eventKind: EventKind;
  monitorModel: MonitorModel;
  isConfigured: boolean;
  poolEventAbi: readonly [AbiEvent];
};

const V2_SYNC_EVENT = parseAbiItem(
  "event Sync(uint112 reserve0, uint112 reserve1)"
) as AbiEvent;

// SyncSwap ClassicPool emits Sync with uint256 reserves (not uint112)
const SYNCSWAP_SYNC_EVENT = parseAbiItem(
  "event Sync(uint256 reserve0, uint256 reserve1)"
) as AbiEvent;

const V3_SWAP_EVENT = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)"
) as AbiEvent;

const TRADER_JOE_SWAP_EVENT = parseAbiItem(
  "event Swap(address indexed sender, address indexed to, uint24 activeId, uint24 protocolFees, uint24 volatilityAccumulator, bytes32 amountsIn, bytes32 amountsOut)"
) as AbiEvent;

function getOptionalAddress(name: string): string {
  return process.env[name] ?? zeroAddress;
}

function createDex(config: Omit<DexConfig, "isConfigured">): DexConfig {
  return {
    ...config,
    isConfigured:
      config.routerAddress !== zeroAddress && config.factoryAddress !== zeroAddress
  };
}

export const DEXES: DexConfig[] = [
  createDex({
    name: "Aerodrome Slipstream",
    type: "slipstream",
    routerAddress: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
    factoryAddress: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da",
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 8453,
    eventKind: "swap",
    monitorModel: "v3",
    poolEventAbi: [V3_SWAP_EVENT]
  }),
  createDex({
    name: "Uniswap V3 (Base)",
    type: "v3",
    routerAddress: "0x2626664c2603336E57B271c5C0b26F421741e481",
    factoryAddress: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 8453,
    eventKind: "swap",
    monitorModel: "v3",
    poolEventAbi: [V3_SWAP_EVENT]
  }),
  createDex({
    name: "BaseSwap",
    type: "v2",
    routerAddress: getOptionalAddress("BASESWAP_BASE_ROUTER"),
    factoryAddress: getOptionalAddress("BASESWAP_BASE_FACTORY"),
    dexTypeId: 0,
    defaultFeeBps: 30,
    chainId: 8453,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [V2_SYNC_EVENT]
  }),
  createDex({
    name: "DackieSwap",
    type: "v2",
    routerAddress: getOptionalAddress("DACKIESWAP_BASE_ROUTER"),
    factoryAddress: getOptionalAddress("DACKIESWAP_BASE_FACTORY"),
    dexTypeId: 0,
    defaultFeeBps: 30,
    chainId: 8453,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [V2_SYNC_EVENT]
  }),
  createDex({
    name: "Uniswap V3 (Arbitrum)",
    type: "v3",
    routerAddress: "0xE592427A0AEce92De3Edee1F18E0157C05861564",
    factoryAddress: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 42161,
    eventKind: "swap",
    monitorModel: "v3",
    poolEventAbi: [V3_SWAP_EVENT]
  }),
  createDex({
    name: "Camelot V3",
    type: "camelot",
    routerAddress: "0x1F721E2E82F6676FCE4eA07A5958cF098D339e18",
    factoryAddress: "0x6Dd3FB9653B10e806650F107C3B5A0a6fF974F65",
    dexTypeId: 1,
    defaultFeeBps: 30,
    chainId: 42161,
    eventKind: "swap",
    monitorModel: "v3",
    poolEventAbi: [V3_SWAP_EVENT]
  }),
  createDex({
    name: "Trader Joe V2.1",
    type: "traderjoe",
    routerAddress: getOptionalAddress("TRADER_JOE_ARBITRUM_ROUTER"),
    factoryAddress: getOptionalAddress("TRADER_JOE_ARBITRUM_FACTORY"),
    dexTypeId: 0,
    defaultFeeBps: 25,
    chainId: 42161,
    eventKind: "swap",
    monitorModel: "traderjoe",
    poolEventAbi: [TRADER_JOE_SWAP_EVENT]
  }),
  createDex({
    name: "SushiSwap",
    type: "v2",
    routerAddress: getOptionalAddress("SUSHISWAP_ARBITRUM_ROUTER"),
    factoryAddress: getOptionalAddress("SUSHISWAP_ARBITRUM_FACTORY"),
    dexTypeId: 0,
    defaultFeeBps: 30,
    chainId: 42161,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [V2_SYNC_EVENT]
  }),
  createDex({
    name: "SyncSwap",
    type: "syncswap",
    routerAddress: "0x2da10A1e27bF85cEdD8FFb1AbBe97e53391C0295",
    factoryAddress: "0xf2DAd89f2788a8CD54625C60b55cD3d2D0ACa7Cb",
    dexTypeId: 0,
    defaultFeeBps: 30,
    chainId: 324,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [SYNCSWAP_SYNC_EVENT]
  }),
  createDex({
    name: "Mute.io",
    type: "v2",
    routerAddress: "0x8B791913eB07C32779a16750e3868aA8495F5964",
    factoryAddress: "0x40be1cBa6C5B47cDF9da7f963B6F761F4C60627D",
    dexTypeId: 0,
    defaultFeeBps: 30,
    chainId: 324,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [V2_SYNC_EVENT]
  }),
  createDex({
    name: "SpaceFi",
    type: "v2",
    routerAddress: "0xbE7D1FD1f6748bbDefC4fbaCafBb11C6Fc506d1d",
    factoryAddress: "0x0700fb51560CfC8F896B2c812499D17c5B0bf6A7",
    dexTypeId: 0,
    defaultFeeBps: 30,
    chainId: 324,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [V2_SYNC_EVENT]
  }),
  createDex({
    name: "PancakeSwap V2 (ZKsync)",
    type: "v2",
    routerAddress: "0x5aEaF2883FBf30f3D62471154eDa3C0c1b05942d",
    factoryAddress: "0xd03D8D566183F0086d8D09A84E1e30b58Dd5619d",
    dexTypeId: 0,
    defaultFeeBps: 25,
    chainId: 324,
    eventKind: "sync",
    monitorModel: "v2",
    poolEventAbi: [V2_SYNC_EVENT]
  })
];

export function getDexesForChain(chainId: number): DexConfig[] {
  return DEXES.filter((dex) => dex.chainId === chainId);
}

export function getActiveDexesForChain(chainId: number): DexConfig[] {
  return getDexesForChain(chainId).filter((dex) => dex.isConfigured);
}

export function getDexConfigByName(name: string): DexConfig {
  const config = DEXES.find((dex) => dex.name === name);

  if (!config) {
    throw new Error(`Unsupported dex: ${name}`);
  }

  return config;
}
