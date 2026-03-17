import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ethers, network } from "hardhat";
import { getApiKeyHash, getChainConfig, getChainName } from "./config";

interface DeploymentRecord {
  readonly address: string;
  readonly chainId: number;
  readonly deployer: string;
  readonly transactionHash: string;
  readonly weth: string;
  readonly aavePool: string;
  readonly routers: string[];
  readonly apiKeyHash: string;
}

function getDeploymentPath(chainName: string): string {
  return path.resolve("deployments", `${chainName}.json`);
}

async function saveDeployment(chainName: string, deployment: DeploymentRecord): Promise<void> {
  const outputPath = getDeploymentPath(chainName);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(deployment, null, 2));
}

async function main(): Promise<void> {
  const chainName = getChainName(network.name);
  const chainConfig = getChainConfig(chainName);
  const apiKeyHash = getApiKeyHash();
  const [deployer] = await ethers.getSigners();

  if (!deployer) {
    throw new Error("Missing deployer signer");
  }

  const factory = await ethers.getContractFactory("FlashArbExecutor");
  const contract = await factory.deploy(
    chainConfig.weth,
    chainConfig.aavePool,
    chainConfig.routers,
    apiKeyHash
  );

  await contract.waitForDeployment();

  const deployment: DeploymentRecord = {
    address: await contract.getAddress(),
    chainId: chainConfig.chainId,
    deployer: deployer.address,
    transactionHash: contract.deploymentTransaction()?.hash ?? "",
    weth: chainConfig.weth,
    aavePool: chainConfig.aavePool,
    routers: chainConfig.routers,
    apiKeyHash
  };

  await saveDeployment(chainName, deployment);
  console.log(JSON.stringify(deployment, null, 2));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(message);
  process.exitCode = 1;
});
