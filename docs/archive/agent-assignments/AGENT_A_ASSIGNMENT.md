# Agent A Assignment: Smart Contract Modifications + Deployment

**Model:** Codex (GPT-5.4)
**Branch:** `agent-a/contracts`
**Workspace:** `contracts/`
**Priority:** HIGHEST (other agents depend on deployed ABIs)

## Read First
- `docs/SPEC.md` Section 2
- `contracts/src/FlashArbExecutor.sol`

## Tasks

### A1: Refactor WETH and AAVE_POOL to Constructor Parameters
Change from hardcoded constants to immutable variables set in constructor:
```solidity
address public immutable WETH;
address public immutable AAVE_POOL;
constructor(address _weth, address _aavePool, address[] memory _routers, bytes32 _initialKeyHash) {
    if (_weth == address(0)) revert InvalidParams("Zero WETH");
    if (_aavePool == address(0)) revert InvalidParams("Zero Aave pool");
    WETH = _weth;
    AAVE_POOL = _aavePool;
    // ... rest of existing constructor
}
```
Update ALL references throughout the contract.

### A2: Bug Fix #1 — totalProfit Accounting
Add state variable: `uint256 public totalProfitTransferred;`
In executeOperation(), after `totalProfit += profit`, add: `totalProfitTransferred += profit;`

### A3: Bug Fix #5 — Minimum Deadline Buffer
In _validateParams(), after existing deadline check, add:
`if (params.deadline < block.timestamp + 30) revert InvalidParams("Deadline buffer too short");`

### A4: Hardhat Configuration
Create `contracts/hardhat.config.ts` with networks: base (8453), arbitrum (42161), zksync (324).
Create `contracts/package.json` with hardhat, @nomicfoundation/hardhat-toolbox, dotenv.

### A5: Deployment Scripts
Create `contracts/deploy/deploy.ts`:
- Reads chain-specific addresses from config (see SPEC.md Section 2.4)
- Computes API key hash from env var
- Deploys with constructor args: (weth, aavePool, routers, apiKeyHash)
- Saves deployment to `contracts/deployments/{chainName}.json`

Chain configs:
- Base: WETH=0x4200...0006, AavePool=0xA238Dd...1c5, Routers=[Aerodrome 0xcF77a3..., UniV3 0x2626664...]
- Arbitrum: WETH=0x82aF49...Bab1, AavePool=0x794a61...14aD, Routers=[UniV3 0xE59242..., Camelot 0x1F721E...]
- ZKsync: WETH=0x5AEa57...9a91, AavePool=0x78e304...7C19, Routers=[SyncSwap 0x2da10A...]

### A6: Verification Script
Create `contracts/deploy/verify.ts` — checks router whitelist, getStatus(), getRiskParams().

### A7: Export ABIs
Copy compiled ABI to `shared/src/abis/FlashArbExecutor.json`.

## Deliverables
1. Modified FlashArbExecutor.sol with fixes + constructor refactor
2. hardhat.config.ts + package.json
3. deploy/deploy.ts + deploy/verify.ts
4. ABI exported to shared/src/abis/
5. Must compile cleanly with zero warnings

## ZKsync Note
May need @matterlabs/hardhat-zksync-solc. If significant changes needed, flag for orchestrator.
