import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";

describe("resolvePoolFeeBps", () => {
  it("should return on-chain fee for v3 monitor model (non-camelot)", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => 500n)
    };
    const result = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(result.feeBps, 5);
    assert.equal(result.feeSource, "on_chain");
    assert.equal(mockClient.readContract.mock.callCount(), 1);
  });

  it("should return default fee for v2 monitor model", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const result = await resolvePoolFeeBps(
      null as any,
      "0xabc",
      "v2",
      "v2",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default");
  });

  it("should skip RPC and return default for camelot type (even though monitorModel=v3)", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => 500n)
    };
    const result = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "camelot",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default");
    assert.equal(mockClient.readContract.mock.callCount(), 0);
  });

  it("should fallback to default on RPC error for v3", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => { throw new Error("RPC timeout"); })
    };
    const result = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default_fallback");
  });

  it("should fallback to default when client is null for v3", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const result = await resolvePoolFeeBps(
      null as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(result.feeBps, 30);
    assert.equal(result.feeSource, "default_fallback");
  });
});

describe("resolvePoolFeeBps fee passthrough contract", () => {
  it("resolved fee differs from default when on-chain fee differs", async () => {
    const { resolvePoolFeeBps } = await import("./scanner-setup.js");
    const mockClient = {
      readContract: mock.fn(async () => 500n)
    };
    const resolved = await resolvePoolFeeBps(
      mockClient as any,
      "0xabc",
      "v3",
      "v3",
      30
    );
    assert.equal(resolved.feeBps, 5, "must return on-chain fee (5 bps), not default (30)");
    assert.notEqual(resolved.feeBps, 30, "fee must NOT be the DEX default");
    assert.equal(resolved.feeSource, "on_chain");
  });
});
