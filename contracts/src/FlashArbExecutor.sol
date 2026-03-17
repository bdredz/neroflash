// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IUniswapV2Router {
    function swapExactTokensForTokens(
        uint256 amountIn, uint256 amountOutMin, address[] calldata path,
        address to, uint256 deadline
    ) external returns (uint256[] memory amounts);
}

interface IUniswapV3Router {
    struct ExactInputSingleParams {
        address tokenIn; address tokenOut; uint24 fee; address recipient;
        uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96;
    }
    struct ExactInputParams {
        bytes path; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum;
    }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256);
    function exactInput(ExactInputParams calldata params) external payable returns (uint256);
}

interface IBalancerVault {
    enum SwapKind { GIVEN_IN, GIVEN_OUT }
    struct SingleSwap {
        bytes32 poolId; SwapKind kind; address assetIn; address assetOut; uint256 amount; bytes userData;
    }
    struct FundManagement {
        address sender; bool fromInternalBalance; address payable recipient; bool toInternalBalance;
    }
    function swap(SingleSwap memory, FundManagement memory, uint256 limit, uint256 deadline)
        external payable returns (uint256);
}

interface ICurvePool {
    function exchange(int128 i, int128 j, uint256 dx, uint256 min_dy) external returns (uint256);
    function exchange_underlying(int128 i, int128 j, uint256 dx, uint256 min_dy) external returns (uint256);
}

interface IAavePool {
    function flashLoanSimple(
        address receiverAddress, address asset, uint256 amount, bytes calldata params, uint16 referralCode
    ) external;
}

interface IWETH {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
}

contract FlashArbExecutor {

    address public immutable WETH;
    address public immutable AAVE_POOL;

    uint8 internal constant DEX_UNIV2        = 0;
    uint8 internal constant DEX_UNIV3_SINGLE = 1;
    uint8 internal constant DEX_UNIV3_MULTI  = 2;
    uint8 internal constant DEX_BALANCER     = 3;
    uint8 internal constant DEX_CURVE        = 4;
    uint8 internal constant MAX_STEPS        = 8;
    uint8 internal constant MAX_AUTH_FAILURES = 5;

    address public immutable owner;

    uint256 public maxTradeAmount = 10 ether;
    uint256 public maxDailyLoss = 0.5 ether;
    uint256 public tradeCooldown = 10;
    uint256 public withdrawalTimelockThreshold = 5 ether;
    uint256 public withdrawalTimelockDelay = 24 hours;

    bool    public paused;
    uint8   private _locked;
    bytes32 private _apiKeyHash;
    uint8   public authFailures;

    mapping(address => bool) public whitelistedRouters;
    uint256 public totalTrades;
    uint256 public totalProfit;
    uint256 public totalProfitTransferred;

    uint256 public lastTradeTime;

    uint256 public dailyLossAmount;
    uint256 public dailyLossResetTime;

    struct PendingWithdrawal {
        address token;
        uint256 amount;
        uint256 executeAfter;
        bool    isETH;
    }
    PendingWithdrawal public pendingWithdrawal;

    struct SwapStep {
        uint8   dexType;
        address router;
        address tokenIn;
        address tokenOut;
        uint24  fee;
        uint256 amountOutMin;
        bytes   extraData;
    }

    struct ArbParams {
        address     baseToken;
        uint256     amountIn;
        SwapStep[]  steps;
        uint256     minProfit;
        uint256     deadline;
        bool        useFlashLoan;
        bool        revertOnFailure;
    }

    event ArbExecuted(address indexed baseToken, uint256 amountIn, uint256 profit, uint256 numSteps, bool usedFlashLoan);
    event StepExecuted(uint256 indexed stepIndex, uint8 dexType, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut);
    event RouterWhitelisted(address indexed router, bool status);
    event PauseStatusChanged(bool paused);
    event Deposit(address indexed token, uint256 amount);
    event Withdrawal(address indexed token, uint256 amount);
    event ApprovalRevoked(address indexed token, address indexed spender);
    event ApiKeyRotated(uint256 timestamp);
    event AuthFailure(uint8 consecutiveFailures, uint256 timestamp);
    event AutoPaused(string reason, uint256 timestamp);
    event RiskParamsUpdated(uint256 maxTrade, uint256 maxLoss, uint256 cooldown);
    event WithdrawalQueued(address token, uint256 amount, uint256 executeAfter);
    event WithdrawalCancelled(address token, uint256 amount);
    event DailyLossRecorded(uint256 lossAmount, uint256 totalDailyLoss, uint256 maxAllowed);

    error NotOwner();
    error NotAavePool();
    error InvalidInitiator();
    error ContractPaused();
    error ReentrancyDetected();
    error InvalidParams(string reason);
    error RouterNotWhitelisted(address router);
    error SelfCallForbidden();
    error DeadlineExpired();
    error InsufficientProfit(uint256 actual, uint256 required);
    error SwapStepFailed(uint256 stepIndex, string reason);
    error UnknownDexType(uint8 dexType);
    error TransferFailed(address token, address to, uint256 amount);
    error ApproveFailed(address token, address spender);
    error ETHTransferFailed(address to, uint256 amount);
    error OnlyWETH();
    error InvalidApiKey();
    error TradeAmountExceeded(uint256 requested, uint256 max);
    error TradeCooldownActive(uint256 nextAllowed);
    error DailyLossExceeded(uint256 current, uint256 max);
    error WithdrawalTimelocked(uint256 executeAfter);
    error NoPendingWithdrawal();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_locked == 1) revert ReentrancyDetected();
        _locked = 1;
        _;
        _locked = 0;
    }

    modifier whenNotPaused() {
        if (paused) revert ContractPaused();
        _;
    }

    modifier authenticated(bytes32 _apiKey) {
        if (msg.sender != owner) revert NotOwner();
        if (keccak256(abi.encodePacked(_apiKey)) != _apiKeyHash) {
            authFailures++;
            emit AuthFailure(authFailures, block.timestamp);
            if (authFailures >= MAX_AUTH_FAILURES) {
                paused = true;
                emit AutoPaused("brute-force", block.timestamp);
            }
            revert InvalidApiKey();
        }
        if (authFailures > 0) authFailures = 0;
        _;
    }

    constructor(
        address _weth,
        address _aavePool,
        address[] memory _routers,
        bytes32 _initialKeyHash
    ) {
        if (_weth == address(0)) revert InvalidParams("Zero WETH");
        if (_aavePool == address(0)) revert InvalidParams("Zero Aave pool");
        if (_initialKeyHash == bytes32(0)) revert InvalidParams("Zero API key hash");
        owner = msg.sender;
        WETH = _weth;
        AAVE_POOL = _aavePool;
        _apiKeyHash = _initialKeyHash;
        dailyLossResetTime = block.timestamp;

        for (uint256 i; i < _routers.length; ++i) {
            if (_routers[i] == address(0)) revert InvalidParams("Zero router");
            if (_routers[i] == address(this)) revert SelfCallForbidden();
            whitelistedRouters[_routers[i]] = true;
            emit RouterWhitelisted(_routers[i], true);
        }
    }

    function execute(bytes32 _apiKey, ArbParams calldata params)
        external authenticated(_apiKey) nonReentrant whenNotPaused
    {
        if (params.amountIn > maxTradeAmount) {
            revert TradeAmountExceeded(params.amountIn, maxTradeAmount);
        }

        if (block.timestamp < lastTradeTime + tradeCooldown) {
            revert TradeCooldownActive(lastTradeTime + tradeCooldown);
        }

        _resetDailyLossIfNeeded();
        if (dailyLossAmount >= maxDailyLoss) {
            revert DailyLossExceeded(dailyLossAmount, maxDailyLoss);
        }

        _validateParams(params);
        lastTradeTime = block.timestamp;

        if (params.useFlashLoan) {
            _executeWithFlashLoan(params);
        } else {
            _executeWithOwnCapital(params);
        }
    }

    function executeOperation(
        address asset, uint256 amount, uint256 premium, address initiator, bytes calldata data
    ) external returns (bool) {
        if (msg.sender != AAVE_POOL) revert NotAavePool();
        if (initiator != address(this)) revert InvalidInitiator();

        ArbParams memory params = abi.decode(data, (ArbParams));
        if (params.baseToken != asset) revert InvalidParams("Token mismatch");
        if (params.amountIn != amount) revert InvalidParams("Amount mismatch");

        _executeSteps(params);

        uint256 currentBalance = IERC20(asset).balanceOf(address(this));
        uint256 totalDebt = amount + premium;

        if (currentBalance < totalDebt && params.revertOnFailure) {
            revert InsufficientProfit(0, params.minProfit);
        }

        uint256 profit = currentBalance > totalDebt ? currentBalance - totalDebt : 0;

        if (profit < params.minProfit && params.revertOnFailure) {
            revert InsufficientProfit(profit, params.minProfit);
        }

        if (currentBalance < amount) {
            uint256 loss = amount - currentBalance;
            _recordDailyLoss(loss);
        }

        _approveExact(asset, AAVE_POOL, totalDebt);
        if (profit > 0) {
            _safeTransfer(asset, owner, profit);
            totalProfitTransferred += profit;
        }

        totalTrades++;
        totalProfit += profit;
        emit ArbExecuted(asset, amount, profit, params.steps.length, true);
        return true;
    }

    function _executeWithFlashLoan(ArbParams calldata params) internal {
        IAavePool(AAVE_POOL).flashLoanSimple(
            address(this), params.baseToken, params.amountIn, abi.encode(params), 0
        );
    }

    function _executeWithOwnCapital(ArbParams calldata params) internal {
        uint256 balanceBefore = IERC20(params.baseToken).balanceOf(address(this));
        if (balanceBefore < params.amountIn) revert InvalidParams("Insufficient capital");

        _executeSteps(params);

        uint256 balanceAfter = IERC20(params.baseToken).balanceOf(address(this));

        if (balanceAfter < balanceBefore) {
            uint256 loss = balanceBefore - balanceAfter;
            _recordDailyLoss(loss);

            if (params.revertOnFailure) revert InsufficientProfit(0, params.minProfit);
            return;
        }

        uint256 profit = balanceAfter - balanceBefore;

        if (profit < params.minProfit) {
            if (params.revertOnFailure) revert InsufficientProfit(profit, params.minProfit);
            return;
        }

        if (profit > 0) {
            _safeTransfer(params.baseToken, owner, profit);
            totalProfitTransferred += profit;
        }

        totalTrades++;
        totalProfit += profit;
        emit ArbExecuted(params.baseToken, params.amountIn, profit, params.steps.length, false);
    }

    function _executeSteps(ArbParams memory params) internal {
        uint256 currentAmount = params.amountIn;

        for (uint256 i; i < params.steps.length; ++i) {
            SwapStep memory step = params.steps[i];
            uint256 amountOut = _executeSwap(step, currentAmount, params.deadline);
            if (amountOut < step.amountOutMin) revert SwapStepFailed(i, "Slippage exceeded");
            emit StepExecuted(i, step.dexType, step.tokenIn, step.tokenOut, currentAmount, amountOut);
            currentAmount = amountOut;
        }
    }

    function _executeSwap(
        SwapStep memory step,
        uint256 amountIn,
        uint256 deadline
    ) internal returns (uint256) {
        if (!whitelistedRouters[step.router]) revert RouterNotWhitelisted(step.router);
        if (step.router == address(this)) revert SelfCallForbidden();

        if (step.dexType == DEX_UNIV2)        return _swapV2(step, amountIn, deadline);
        if (step.dexType == DEX_UNIV3_SINGLE) return _swapV3Single(step, amountIn, deadline);
        if (step.dexType == DEX_UNIV3_MULTI)  return _swapV3Multi(step, amountIn, deadline);
        if (step.dexType == DEX_BALANCER)      return _swapBalancer(step, amountIn, deadline);
        if (step.dexType == DEX_CURVE)         return _swapCurve(step, amountIn);
        revert UnknownDexType(step.dexType);
    }

    function _swapV2(SwapStep memory step, uint256 amountIn, uint256 deadline) internal returns (uint256) {
        _approveExact(step.tokenIn, step.router, amountIn);

        address[] memory path;
        if (step.extraData.length > 0) {
            path = abi.decode(step.extraData, (address[]));
            if (path[0] != step.tokenIn || path[path.length - 1] != step.tokenOut)
                revert InvalidParams("V2 path mismatch");
        } else {
            path = new address[](2);
            path[0] = step.tokenIn;
            path[1] = step.tokenOut;
        }

        uint256[] memory amounts = IUniswapV2Router(step.router)
            .swapExactTokensForTokens(amountIn, step.amountOutMin, path, address(this), deadline);
        return amounts[amounts.length - 1];
    }

    function _swapV3Single(SwapStep memory step, uint256 amountIn, uint256 deadline) internal returns (uint256) {
        _approveExact(step.tokenIn, step.router, amountIn);
        return IUniswapV3Router(step.router).exactInputSingle(
            IUniswapV3Router.ExactInputSingleParams({
                tokenIn: step.tokenIn, tokenOut: step.tokenOut, fee: step.fee,
                recipient: address(this), deadline: deadline, amountIn: amountIn,
                amountOutMinimum: step.amountOutMin, sqrtPriceLimitX96: 0
            })
        );
    }

    function _swapV3Multi(SwapStep memory step, uint256 amountIn, uint256 deadline) internal returns (uint256) {
        _approveExact(step.tokenIn, step.router, amountIn);
        if (step.extraData.length < 43) revert InvalidParams("V3 path too short");
        return IUniswapV3Router(step.router).exactInput(
            IUniswapV3Router.ExactInputParams({
                path: step.extraData, recipient: address(this),
                deadline: deadline, amountIn: amountIn, amountOutMinimum: step.amountOutMin
            })
        );
    }

    function _swapBalancer(SwapStep memory step, uint256 amountIn, uint256 deadline) internal returns (uint256) {
        _approveExact(step.tokenIn, step.router, amountIn);
        if (step.extraData.length < 32) revert InvalidParams("Missing Balancer poolId");

        return IBalancerVault(step.router).swap(
            IBalancerVault.SingleSwap({
                poolId: abi.decode(step.extraData, (bytes32)),
                kind: IBalancerVault.SwapKind.GIVEN_IN,
                assetIn: step.tokenIn, assetOut: step.tokenOut, amount: amountIn, userData: ""
            }),
            IBalancerVault.FundManagement({
                sender: address(this), fromInternalBalance: false,
                recipient: payable(address(this)), toInternalBalance: false
            }),
            step.amountOutMin, deadline
        );
    }

    function _swapCurve(SwapStep memory step, uint256 amountIn) internal returns (uint256) {
        _approveExact(step.tokenIn, step.router, amountIn);
        if (step.extraData.length < 96) revert InvalidParams("Missing Curve indices");

        (int128 i, int128 j, bool useUnderlying) = abi.decode(step.extraData, (int128, int128, bool));
        if (useUnderlying) return ICurvePool(step.router).exchange_underlying(i, j, amountIn, step.amountOutMin);
        return ICurvePool(step.router).exchange(i, j, amountIn, step.amountOutMin);
    }

    function _resetDailyLossIfNeeded() internal {
        if (block.timestamp >= dailyLossResetTime + 1 days) {
            dailyLossAmount = 0;
            dailyLossResetTime = block.timestamp;
        }
    }

    function _recordDailyLoss(uint256 loss) internal {
        _resetDailyLossIfNeeded();
        dailyLossAmount += loss;
        emit DailyLossRecorded(loss, dailyLossAmount, maxDailyLoss);

        if (dailyLossAmount >= maxDailyLoss) {
            paused = true;
            emit AutoPaused("daily-loss-limit", block.timestamp);
        }
    }

    function _validateParams(ArbParams calldata params) internal view {
        if (params.baseToken == address(0))   revert InvalidParams("Zero base token");
        if (params.amountIn == 0)              revert InvalidParams("Zero amount");
        if (params.steps.length == 0)          revert InvalidParams("No steps");
        if (params.steps.length > MAX_STEPS)   revert InvalidParams("Too many steps");
        if (block.timestamp > params.deadline) revert DeadlineExpired();
        if (params.deadline < block.timestamp + 30) revert InvalidParams("Deadline buffer too short");

        if (params.steps[0].tokenIn != params.baseToken)
            revert InvalidParams("First step tokenIn != baseToken");
        if (params.steps[params.steps.length - 1].tokenOut != params.baseToken)
            revert InvalidParams("Last step tokenOut != baseToken");

        for (uint256 i; i < params.steps.length; ++i) {
            if (i > 0 && params.steps[i].tokenIn != params.steps[i - 1].tokenOut)
                revert InvalidParams("Step chain broken");
            if (!whitelistedRouters[params.steps[i].router])
                revert RouterNotWhitelisted(params.steps[i].router);
            if (params.steps[i].router == address(this))
                revert SelfCallForbidden();
            if (params.steps[i].tokenIn == address(0) || params.steps[i].tokenOut == address(0))
                revert InvalidParams("Zero token in step");
            if (params.steps[i].tokenIn == params.steps[i].tokenOut)
                revert InvalidParams("Same token in/out");
        }
    }

    function _approveExact(address token, address spender, uint256 amount) internal {
        uint256 curr = IERC20(token).allowance(address(this), spender);

        if (curr > 0) {
            _safeApproveCall(token, spender, 0);
        }

        _safeApproveCall(token, spender, amount);
    }

    function _safeApproveCall(address token, address spender, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
        if (!ok || (data.length > 0 && !abi.decode(data, (bool)))) revert ApproveFailed(token, spender);
    }

    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        if (!ok || (data.length > 0 && !abi.decode(data, (bool)))) revert TransferFailed(token, to, amount);
    }

    function rotateApiKey(bytes32 _newKeyHash) external onlyOwner {
        if (_newKeyHash == bytes32(0)) revert InvalidParams("Zero key hash");
        _apiKeyHash = _newKeyHash;
        authFailures = 0;
        emit ApiKeyRotated(block.timestamp);
    }

    function resetAuthFailures() external onlyOwner {
        authFailures = 0;
    }

    function setRiskParams(
        uint256 _maxTradeAmount,
        uint256 _maxDailyLoss,
        uint256 _tradeCooldown
    ) external onlyOwner {
        if (_maxTradeAmount == 0)       revert InvalidParams("Zero max trade");
        if (_maxTradeAmount > 100 ether) revert InvalidParams("Max trade too high");
        if (_maxDailyLoss == 0)          revert InvalidParams("Zero max loss");
        if (_maxDailyLoss > 10 ether)    revert InvalidParams("Max loss too high");
        if (_tradeCooldown > 1 hours)    revert InvalidParams("Cooldown too long");
        maxTradeAmount = _maxTradeAmount;
        maxDailyLoss = _maxDailyLoss;
        tradeCooldown = _tradeCooldown;
        emit RiskParamsUpdated(_maxTradeAmount, _maxDailyLoss, _tradeCooldown);
    }

    function setWithdrawalTimelock(uint256 _threshold, uint256 _delay) external onlyOwner {
        if (_delay > 7 days) revert InvalidParams("Delay too long");
        if (_delay < 1 hours && _delay != 0) revert InvalidParams("Delay too short");
        if (_threshold > 100 ether) revert InvalidParams("Threshold too high");
        withdrawalTimelockThreshold = _threshold;
        withdrawalTimelockDelay = _delay;
    }

    function depositETH() external payable onlyOwner {
        if (msg.value == 0) revert InvalidParams("Zero deposit");
        IWETH(WETH).deposit{value: msg.value}();
        emit Deposit(WETH, msg.value);
    }

    function withdrawETH(uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert InvalidParams("Zero amount");
        uint256 bal = IERC20(WETH).balanceOf(address(this));
        if (bal < amount) revert InvalidParams("Insufficient WETH");

        if (amount >= withdrawalTimelockThreshold) {
            pendingWithdrawal = PendingWithdrawal({
                token: WETH,
                amount: amount,
                executeAfter: block.timestamp + withdrawalTimelockDelay,
                isETH: true
            });
            emit WithdrawalQueued(WETH, amount, pendingWithdrawal.executeAfter);
            return;
        }

        IWETH(WETH).withdraw(amount);
        (bool ok,) = owner.call{value: amount}("");
        if (!ok) revert ETHTransferFailed(owner, amount);
        emit Withdrawal(WETH, amount);
    }

    function withdrawToken(address token, uint256 amount) external onlyOwner {
        if (token == address(0)) revert InvalidParams("Zero token");
        if (amount == 0) amount = IERC20(token).balanceOf(address(this));
        if (amount == 0) revert InvalidParams("No balance");

        if (amount >= withdrawalTimelockThreshold) {
            pendingWithdrawal = PendingWithdrawal({
                token: token,
                amount: amount,
                executeAfter: block.timestamp + withdrawalTimelockDelay,
                isETH: false
            });
            emit WithdrawalQueued(token, amount, pendingWithdrawal.executeAfter);
            return;
        }

        _safeTransfer(token, owner, amount);
        emit Withdrawal(token, amount);
    }

    function executeWithdrawal() external onlyOwner nonReentrant {
        PendingWithdrawal memory pw = pendingWithdrawal;
        if (pw.amount == 0) revert NoPendingWithdrawal();
        if (block.timestamp < pw.executeAfter) revert WithdrawalTimelocked(pw.executeAfter);

        delete pendingWithdrawal;

        if (pw.isETH) {
            IWETH(WETH).withdraw(pw.amount);
            (bool ok,) = owner.call{value: pw.amount}("");
            if (!ok) revert ETHTransferFailed(owner, pw.amount);
        } else {
            _safeTransfer(pw.token, owner, pw.amount);
        }

        emit Withdrawal(pw.token, pw.amount);
    }

    function cancelWithdrawal() external onlyOwner {
        PendingWithdrawal memory pw = pendingWithdrawal;
        if (pw.amount == 0) revert NoPendingWithdrawal();
        delete pendingWithdrawal;
        emit WithdrawalCancelled(pw.token, pw.amount);
    }

    function setRouterWhitelist(address router, bool status) external onlyOwner {
        if (router == address(0)) revert InvalidParams("Zero router");
        if (router == address(this)) revert SelfCallForbidden();
        whitelistedRouters[router] = status;
        emit RouterWhitelisted(router, status);
    }

    function setRouterWhitelistBatch(address[] calldata routers, bool[] calldata statuses) external onlyOwner {
        if (routers.length != statuses.length) revert InvalidParams("Length mismatch");
        for (uint256 i; i < routers.length; ++i) {
            if (routers[i] == address(0)) revert InvalidParams("Zero router");
            if (routers[i] == address(this)) revert SelfCallForbidden();
            whitelistedRouters[routers[i]] = statuses[i];
            emit RouterWhitelisted(routers[i], statuses[i]);
        }
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PauseStatusChanged(_paused);
    }

    function emergencyRevokeApproval(address token, address spender) external onlyOwner {
        _safeApproveCall(token, spender, 0);
        emit ApprovalRevoked(token, spender);
    }

    function getBalance(address token) external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    function getBalances(address[] calldata tokens) external view returns (uint256[] memory balances) {
        balances = new uint256[](tokens.length);
        for (uint256 i; i < tokens.length; ++i) balances[i] = IERC20(tokens[i]).balanceOf(address(this));
    }

    function getStatus() external view returns (
        uint256 _totalTrades, uint256 _totalProfit, bool _paused,
        uint256 _wethBalance, uint256 _ethBalance, uint8 _authFailures,
        uint256 _dailyLoss, uint256 _maxDailyLoss, uint256 _lastTradeTime
    ) {
        return (
            totalTrades, totalProfit, paused,
            IERC20(WETH).balanceOf(address(this)), address(this).balance,
            authFailures, dailyLossAmount, maxDailyLoss, lastTradeTime
        );
    }

    function getRiskParams() external view returns (
        uint256 _maxTradeAmount, uint256 _maxDailyLoss, uint256 _tradeCooldown,
        uint256 _timelockThreshold, uint256 _timelockDelay
    ) {
        return (maxTradeAmount, maxDailyLoss, tradeCooldown, withdrawalTimelockThreshold, withdrawalTimelockDelay);
    }

    function getPendingWithdrawal() external view returns (
        address token, uint256 amount, uint256 executeAfter, bool isETH
    ) {
        PendingWithdrawal memory pw = pendingWithdrawal;
        return (pw.token, pw.amount, pw.executeAfter, pw.isETH);
    }

    function isRouterWhitelisted(address router) external view returns (bool) {
        return whitelistedRouters[router];
    }

    function verifyApiKey(bytes32 _apiKey) external view onlyOwner returns (bool) {
        return keccak256(abi.encodePacked(_apiKey)) == _apiKeyHash;
    }

    receive() external payable {
        if (msg.sender != WETH) revert OnlyWETH();
    }
}
