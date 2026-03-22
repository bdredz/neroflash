import { readFile } from "node:fs/promises";
import path from "node:path";
import { ethers, network } from "hardhat";
import { getChainConfig, getChainName, getApiKeyBytes32 } from "./config";

interface DeploymentRecord {
  readonly address: string;
}

function getDeploymentPath(chainName: string): string {
  return path.resolve("deployments", `${chainName}.json`);
}

function toStrings(values: readonly bigint[]): string[] {
  return values.map((value) => value.toString());
}

async function readDeployment(chainName: string): Promise<DeploymentRecord> {
  const filePath = getDeploymentPath(chainName);
  const file = await readFile(filePath, "utf8");
  return JSON.parse(file) as DeploymentRecord;
}

async function main(): Promise<void> {
  const chainName = getChainName(network.name);
  const chainConfig = getChainConfig(chainName);
  const deployment = await readDeployment(chainName);
  const executor = await ethers.getContractAt("FlashArbExecutor", deployment.address);

  // Get API key bytes32 for onchain verification
  const apiKeyBytes32 = getApiKeyBytes32();

  const [weth, aavePool, status, risk, whitelist, apiKeyValid] = await Promise.all([
    executor.WETH(),
    executor.AAVE_POOL(),
    executor.getStatus(),
    executor.getRiskParams(),
    Promise.all(chainConfig.routers.map((router) => executor.isRouterWhitelisted(router))),
    executor.verifyApiKey(apiKeyBytes32)
  ]);

  if (weth !== chainConfig.weth) throw new Error("Configured WETH does not match deployment");
  if (aavePool !== chainConfig.aavePool) throw new Error("Configured Aave pool does not match deployment");
  if (whitelist.some((value) => !value)) throw new Error("Router whitelist check failed");
  if (!apiKeyValid) throw new Error("API key verification failed — onchain hash does not match local key");

  console.log(
    JSON.stringify(
      {
        address: deployment.address,
        chain: chainName,
        weth,
        aavePool,
        routers: chainConfig.routers,
        routerWhitelist: whitelist,
        apiKeyVerified: apiKeyValid,
        status: toStrings(status.slice(0, 2) as unknown as bigint[]).concat([
          String(status[2]),
          status[3].toString(),
          status[4].toString(),
          status[5].toString(),
          status[6].toString(),
          status[7].toString(),
          status[8].toString()
        ]),
        riskParams: toStrings(risk as unknown as bigint[])
      },
      null,
      2
    )
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(message);
  process.exitCode = 1;
});
