import { ethers } from "ethers";

export type SupportedChainName = "base" | "arbitrum" | "zksync";

export interface ChainConfig {
  readonly chainId: number;
  readonly weth: string;
  readonly aavePool: string;
  readonly routers: string[];
}

export const CHAIN_CONFIGS: Record<SupportedChainName, ChainConfig> = {
  base: {
    chainId: 8453,
    weth: "0x4200000000000000000000000000000000000006",
    aavePool: "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5",
    routers: [
      "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
      "0x2626664c2603336E57B271c5C0b26F421741e481"
    ]
  },
  arbitrum: {
    chainId: 42161,
    weth: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    aavePool: "0x794a61358D6845594F94dc1DB02A252b5b4814aD",
    routers: [
      "0xE592427A0AEce92De3Edee1F18E0157C05861564",
      "0x1F721E2E82F6676FCE4eA07A5958cF098D339e18"
    ]
  },
  zksync: {
    chainId: 324,
    weth: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
    aavePool: "0x78e30497A3c7527d953C6B1E3541b021A98Ac43c",
    routers: ["0x2da10A1e27bF85cEdD8FFb1AbBe97e53391C0295"]
  }
};

export function getChainName(name: string): SupportedChainName {
  if (name in CHAIN_CONFIGS) {
    return name as SupportedChainName;
  }

  throw new Error(`Unsupported network: ${name}`);
}

export function getChainConfig(name: string): ChainConfig {
  return CHAIN_CONFIGS[getChainName(name)];
}

export function getApiKeyHash(): string {
  const apiKey = process.env.FLASH_API_KEY || process.env.API_KEY_RAW;

  if (!apiKey) {
    throw new Error("Missing FLASH_API_KEY or API_KEY_RAW");
  }

  let bytes32: string;

  if (ethers.isHexString(apiKey, 32)) {
    // Already a 32-byte hex value
    bytes32 = apiKey;
  } else {
    // Convert string to bytes32 (right-padded with zeros) — matches scanner's
    // viem stringToHex(rawKey, { size: 32 }) encoding.
    // encodeBytes32String only supports ≤31 bytes, so we manually encode:
    // take first 32 bytes of UTF-8 string, hex-encode, right-pad to 64 hex chars.
    const raw = ethers.toUtf8Bytes(apiKey).slice(0, 32);
    bytes32 = "0x" + ethers.hexlify(raw).slice(2).padEnd(64, "0");
  }

  // Hash the bytes32 — matches contract's keccak256(abi.encodePacked(_apiKey))
  return ethers.solidityPackedKeccak256(["bytes32"], [bytes32]);
}

/** Returns the raw bytes32 API key (pre-hash) for onchain verification via verifyApiKey(). */
export function getApiKeyBytes32(): string {
  const apiKey = process.env.FLASH_API_KEY || process.env.API_KEY_RAW;

  if (!apiKey) {
    throw new Error("Missing FLASH_API_KEY or API_KEY_RAW");
  }

  if (ethers.isHexString(apiKey, 32)) {
    return apiKey;
  }

  const raw = ethers.toUtf8Bytes(apiKey).slice(0, 32);
  return "0x" + ethers.hexlify(raw).slice(2).padEnd(64, "0");
}
