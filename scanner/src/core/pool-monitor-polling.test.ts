import { describe, it, after } from "node:test";
import { strict as assert } from "node:assert";
import { PoolMonitor, type MonitoredPool } from "./pool-monitor.js";
import { PriceRegistry } from "./price-registry.js";
import type { ChainConfig } from "neroflash-shared";

const POLLING_CHAIN: ChainConfig = {
  name: "test-polling",
  chainId: 999,
  wsRpc: "",
  httpRpc: "http://localhost:8545",
  contractAddress: "",
  weth: "0x0000000000000000000000000000000000000001",
  usdc: "0x0000000000000000000000000000000000000002",
  blockTimeMs: 1000,
  avgGasCostUsd: 0.01,
  flashLoanFeeBps: 5,
  supportsSubscriptions: false
};

const WS_CHAIN: ChainConfig = {
  ...POLLING_CHAIN,
  name: "test-ws",
  wsRpc: "wss://example.com",
  supportsSubscriptions: true
};

const FAKE_POOL: MonitoredPool = {
  poolAddress: "0xDeadBeef00000000000000000000000000000099",
  dex: {
    name: "test-dex",
    type: "v2",
    routerAddress: "0x0000000000000000000000000000000000000000",
    factoryAddress: "0x0000000000000000000000000000000000000000",
    dexTypeId: 0,
    eventKind: "sync" as const,
    poolEventAbi: [],
    feeSchedule: []
  } as any,
  token0: "0x0000000000000000000000000000000000000001",
  token1: "0x0000000000000000000000000000000000000002",
  feeBps: 30
};

describe("PoolMonitor polling mode", () => {
  it("constructor accepts polling chain config without error", () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: POLLING_CHAIN, registry });
    assert.ok(monitor, "monitor should be created");
  });

  it("constructor accepts ws chain config without error", () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: WS_CHAIN, registry });
    assert.ok(monitor, "monitor should be created");
  });

  it("start() rejects if httpRpc is empty for polling chain", async () => {
    const registry = new PriceRegistry();
    const chain: ChainConfig = { ...POLLING_CHAIN, httpRpc: "" };
    const monitor = new PoolMonitor({ chain, registry });

    await assert.rejects(
      () => monitor.start(),
      { message: `Missing httpRpc for ${chain.name}` }
    );
  });

  it("start() rejects if wsRpc is empty for subscription chain", async () => {
    const registry = new PriceRegistry();
    const chain: ChainConfig = { ...WS_CHAIN, wsRpc: "" };
    const monitor = new PoolMonitor({ chain, registry });

    await assert.rejects(
      () => monitor.start(),
      { message: `Missing wsRpc for ${chain.name}` }
    );
  });

  it("health snapshot returns connected: false before start", () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: POLLING_CHAIN, registry });
    const snapshot = monitor.getHealthSnapshot();

    assert.equal(snapshot.connected, false);
    assert.equal(snapshot.watchedPools, 0);
    assert.equal(snapshot.reconnectCount, 0);
    assert.equal(snapshot.lastBlockAt, undefined);
    assert.equal(snapshot.lastPoolUpdateAt, undefined);
    assert.equal(snapshot.lastError, undefined);
  });

  it("stop() is idempotent — calling twice does not throw", async () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: POLLING_CHAIN, registry });

    await monitor.stop();
    await monitor.stop();
    // If we get here without throwing, the test passes
    assert.ok(true);
  });

  it("addPool() works before start and populates health snapshot", async () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: POLLING_CHAIN, registry });

    await monitor.addPool(FAKE_POOL);

    const snapshot = monitor.getHealthSnapshot();
    assert.equal(snapshot.watchedPools, 1, "pool count should be 1");
    assert.equal(snapshot.connected, false, "should not be connected before start");
  });

  it("addPool() normalises pool address to lowercase", async () => {
    const registry = new PriceRegistry();
    const monitor = new PoolMonitor({ chain: POLLING_CHAIN, registry });

    await monitor.addPool(FAKE_POOL);

    // Add a second pool with same address (different case) — should overwrite
    await monitor.addPool({
      ...FAKE_POOL,
      poolAddress: FAKE_POOL.poolAddress.toUpperCase()
    });

    const snapshot = monitor.getHealthSnapshot();
    assert.equal(snapshot.watchedPools, 1, "duplicate address should overwrite");
  });
});
