import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
import { HardhatUserConfig } from "hardhat/config";

dotenv.config();

const DEFAULT_RPC_URL = "http://127.0.0.1:8545";

function getAccounts(): string[] {
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;
  return privateKey ? [privateKey] : [];
}

function getRpcUrl(envName: string): string {
  return process.env[envName] ?? DEFAULT_RPC_URL;
}

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200
      }
    }
  },
  paths: {
    sources: "./src",
    cache: "./cache",
    artifacts: "./artifacts"
  },
  networks: {
    hardhat: {
      chainId: 31337
    },
    base: {
      chainId: 8453,
      url: getRpcUrl("ALCHEMY_BASE_HTTP"),
      accounts: getAccounts()
    },
    arbitrum: {
      chainId: 42161,
      url: getRpcUrl("ALCHEMY_ARB_HTTP"),
      accounts: getAccounts()
    },
    zksync: {
      chainId: 324,
      url: getRpcUrl("ZKSYNC_RPC_URL"),
      accounts: getAccounts()
    }
  }
};

export default config;
