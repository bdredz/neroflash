import { isHex, toHex, type Abi, type Hex } from "viem";

// Retained for raw API key handling and as a local ABI fallback for isolated scanner tests.
export const FLASH_ARB_EXECUTOR_ABI = [
  {
    inputs: [
      { internalType: "bytes32", name: "_apiKey", type: "bytes32" },
      {
        components: [
          { internalType: "address", name: "baseToken", type: "address" },
          { internalType: "uint256", name: "amountIn", type: "uint256" },
          {
            components: [
              { internalType: "uint8", name: "dexType", type: "uint8" },
              { internalType: "address", name: "router", type: "address" },
              { internalType: "address", name: "tokenIn", type: "address" },
              { internalType: "address", name: "tokenOut", type: "address" },
              { internalType: "uint24", name: "fee", type: "uint24" },
              { internalType: "uint256", name: "amountOutMin", type: "uint256" },
              { internalType: "bytes", name: "extraData", type: "bytes" }
            ],
            internalType: "struct FlashArbExecutor.SwapStep[]",
            name: "steps",
            type: "tuple[]"
          },
          { internalType: "uint256", name: "minProfit", type: "uint256" },
          { internalType: "uint256", name: "deadline", type: "uint256" },
          { internalType: "bool", name: "useFlashLoan", type: "bool" },
          { internalType: "bool", name: "revertOnFailure", type: "bool" }
        ],
        internalType: "struct FlashArbExecutor.ArbParams",
        name: "params",
        type: "tuple"
      }
    ],
    name: "execute",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function"
  },
  {
    anonymous: false,
    inputs: [
      {
        indexed: true,
        internalType: "address",
        name: "baseToken",
        type: "address"
      },
      { indexed: false, internalType: "uint256", name: "amountIn", type: "uint256" },
      { indexed: false, internalType: "uint256", name: "profit", type: "uint256" },
      { indexed: false, internalType: "uint256", name: "numSteps", type: "uint256" },
      {
        indexed: false,
        internalType: "bool",
        name: "usedFlashLoan",
        type: "bool"
      }
    ],
    name: "ArbExecuted",
    type: "event"
  }
] as const satisfies Abi;

export function getRawApiKey(): Hex {
  const rawKey = process.env.FLASH_API_KEY || process.env.API_KEY_RAW;

  if (!rawKey) {
    throw new Error("Missing FLASH_API_KEY or API_KEY_RAW");
  }

  if (isHex(rawKey, { strict: true }) && rawKey.length === 66) {
    return rawKey;
  }

  // Take first 32 bytes of UTF-8 string, right-pad with zeros to bytes32.
  // Matches contracts/deploy/config.ts getApiKeyBytes32() encoding.
  const raw = new TextEncoder().encode(rawKey).slice(0, 32);
  const hex = toHex(raw).slice(2).padEnd(64, "0");
  return `0x${hex}` as Hex;
}
