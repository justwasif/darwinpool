// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {
    IContinuousClearingAuction,
    AuctionParameters
} from "continuous-clearing-auction/interfaces/IContinuousClearingAuction.sol";
import {
    IContinuousClearingAuctionFactory
} from "continuous-clearing-auction/interfaces/IContinuousClearingAuctionFactory.sol";
import {DarwinFeeHook} from "./DarwinFeeHook.sol";
import {FleetController} from "./FleetController.sol";
import {StrategyShareToken} from "./StrategyShareToken.sol";

contract SpeciationLauncher is Ownable, ReentrancyGuard, IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    uint256 private constant Q96 = 1 << 96;
    IPoolManager public immutable poolManager;
    DarwinFeeHook public immutable darwinFeeHook;
    FleetController public immutable fleet;
    IContinuousClearingAuctionFactory public immutable ccaFactory;
    mapping(address => bool) public operators;

    struct LaunchParams {
        bytes32 parentNode;
        bytes32 childNode;
        address signer;
        string name;
        string symbol;
        uint128 auctionSupply;
        uint128 lpSeedSupply;
        address capitalRecipient;
        uint16 capitalBps;
        int24 tickSpacing;
        bytes ccaConfigData;
        bytes32 salt;
    }

    struct SpeciationRecord {
        bytes32 parentNode;
        bytes32 childNode;
        StrategyShareToken shareToken;
        IContinuousClearingAuction auction;
        Currency currency;
        address capitalRecipient;
        uint128 lpSeedSupply;
        uint16 capitalBps;
        int24 tickSpacing;
        bool finalized;
        PoolId poolId;
    }

    mapping(bytes32 => SpeciationRecord) public speciations;
    bool private seeding;
    error Unauthorized();
    error InvalidConfiguration();
    error AlreadyFinalized();
    error AuctionNotReady();
    error InvalidPrice();
    error NoLiquidity();
    event OperatorSet(address indexed account, bool enabled);
    event SpeciationLaunched(
        bytes32 indexed parentNode, bytes32 indexed childNode, address shareToken, address auction
    );
    event SpeciationFinalized(
        bytes32 indexed childNode,
        PoolId indexed poolId,
        uint256 clearingPrice,
        uint256 capitalSent,
        uint256 lpCurrencySeeded,
        uint256 lpTokenSeeded
    );

    constructor(
        IPoolManager manager,
        DarwinFeeHook hook,
        FleetController controller,
        IContinuousClearingAuctionFactory factory,
        address initialOwner
    ) Ownable(initialOwner) {
        if (
            address(manager).code.length == 0 || address(hook).code.length == 0 || address(controller).code.length == 0
                || address(factory).code.length == 0 || address(hook.poolManager()) != address(manager)
                || address(hook.fleet()) != address(controller)
        ) revert InvalidConfiguration();
        poolManager = manager;
        darwinFeeHook = hook;
        fleet = controller;
        ccaFactory = factory;
    }

    modifier onlyOperator() {
        if (msg.sender != owner() && !operators[msg.sender]) revert Unauthorized();
        _;
    }

    function setOperator(address account, bool enabled) external onlyOwner {
        operators[account] = enabled;
        emit OperatorSet(account, enabled);
    }

    function launchSpeciation(LaunchParams calldata p)
        external
        onlyOperator
        nonReentrant
        returns (StrategyShareToken token, IContinuousClearingAuction auction)
    {
        if (
            address(speciations[p.childNode].shareToken) != address(0) || p.auctionSupply == 0 || p.lpSeedSupply == 0
                || p.capitalRecipient == address(0) || p.capitalRecipient == address(this) || p.capitalBps >= 10_000
                || p.tickSpacing < TickMath.MIN_TICK_SPACING || p.tickSpacing > TickMath.MAX_TICK_SPACING
                || !fleet.operators(address(this))
        ) revert InvalidConfiguration();
        AuctionParameters memory config = abi.decode(p.ccaConfigData, (AuctionParameters));
        if (
            (config.currency != address(0) && config.currency.code.length == 0)
                || config.fundsRecipient != address(this) || config.tokensRecipient != address(this)
                || config.startBlock < block.number
        ) revert InvalidConfiguration();
        (, uint64 parentGeneration,, FleetController.Status status,) = fleet.agents(p.parentNode);
        if (status != FleetController.Status.Alive) revert InvalidConfiguration();
        token = new StrategyShareToken(
            p.name,
            p.symbol,
            p.childNode,
            parentGeneration + 1,
            darwinFeeHook,
            address(this),
            uint256(p.auctionSupply) + p.lpSeedSupply
        );
        fleet.registerChildAgent(p.childNode, p.parentNode, p.signer, address(token));
        auction = IContinuousClearingAuction(
            address(ccaFactory.initializeDistribution(address(token), p.auctionSupply, p.ccaConfigData, p.salt))
        );
        if (!token.transfer(address(auction), p.auctionSupply)) revert InvalidConfiguration();
        auction.onTokensReceived();
        speciations[p.childNode] = SpeciationRecord(
            p.parentNode,
            p.childNode,
            token,
            auction,
            Currency.wrap(config.currency),
            p.capitalRecipient,
            p.lpSeedSupply,
            p.capitalBps,
            p.tickSpacing,
            false,
            PoolId.wrap(0)
        );
        emit SpeciationLaunched(p.parentNode, p.childNode, address(token), address(auction));
    }

    function finalizeSpeciation(bytes32 childNode) external onlyOperator nonReentrant {
        SpeciationRecord storage r = speciations[childNode];
        if (r.finalized) revert AlreadyFinalized();
        if (address(r.auction) == address(0) || block.number < r.auction.endBlock()) revert AuctionNotReady();
        r.auction.checkpoint();
        if (!r.auction.isGraduated()) revert AuctionNotReady();
        r.finalized = true;
        uint256 beforeCurrency = r.currency.balanceOfSelf();
        uint256 beforeTokens = r.shareToken.balanceOf(address(this));
        r.auction.sweepCurrency();
        r.auction.sweepUnsoldTokens();
        uint256 raised = r.currency.balanceOfSelf() - beforeCurrency;
        uint256 unsold = r.shareToken.balanceOf(address(this)) - beforeTokens;
        uint256 capital = Math.mulDiv(raised, r.capitalBps, 10_000);
        uint256 price = r.auction.clearingPrice();
        (PoolKey memory key, uint160 sqrtPrice) =
            poolKeyAndPrice(address(r.shareToken), r.currency, r.tickSpacing, price);
        poolManager.initialize(key, sqrtPrice);
        uint256 currencyBudget = raised - capital;
        bool token0 = Currency.unwrap(key.currency0) == address(r.shareToken);
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            sqrtPrice,
            TickMath.getSqrtPriceAtTick(TickMath.minUsableTick(r.tickSpacing)),
            TickMath.getSqrtPriceAtTick(TickMath.maxUsableTick(r.tickSpacing)),
            token0 ? r.lpSeedSupply : currencyBudget,
            token0 ? currencyBudget : r.lpSeedSupply
        );
        if (liquidity == 0) revert NoLiquidity();
        seeding = true;
        (uint256 used0, uint256 used1) =
            abi.decode(poolManager.unlock(abi.encode(key, liquidity, childNode)), (uint256, uint256));
        seeding = false;
        uint256 usedCurrency = token0 ? used1 : used0;
        uint256 usedTokens = token0 ? used0 : used1;
        if (usedCurrency > currencyBudget || usedTokens > r.lpSeedSupply) revert InvalidConfiguration();
        r.poolId = key.toId();
        r.currency.transfer(r.capitalRecipient, capital + currencyBudget - usedCurrency);
        r.shareToken.transfer(r.capitalRecipient, unsold + r.lpSeedSupply - usedTokens);
        emit SpeciationFinalized(childNode, r.poolId, price, capital, usedCurrency, usedTokens);
    }

    function poolKeyAndPrice(address token, Currency currency, int24 spacing, uint256 price)
        public
        view
        returns (PoolKey memory key, uint160 sqrtPrice)
    {
        if (price == 0) revert InvalidPrice();
        bool token0 = token < Currency.unwrap(currency);
        // CCA price is raw currency units per raw share unit in Q96, not a human-decimal price.
        uint256 ratio = token0 ? price : Math.mulDiv(Q96, Q96, price);
        uint256 low;
        uint256 high = uint256(type(uint160).max);
        while (low + 1 < high) {
            uint256 mid = (low + high) / 2;
            uint256 squared = Math.mulDiv(mid, mid, Q96);
            if (squared < ratio || (squared == ratio && mulmod(mid, mid, Q96) == 0)) low = mid;
            else high = mid;
        }
        uint256 value = low;
        if (value <= TickMath.MIN_SQRT_PRICE || value >= TickMath.MAX_SQRT_PRICE) revert InvalidPrice();
        // value is strictly below MAX_SQRT_PRICE, which fits uint160.
        // forge-lint: disable-next-line(unsafe-typecast)
        sqrtPrice = uint160(value);
        key = PoolKey(
            token0 ? Currency.wrap(token) : currency,
            token0 ? currency : Currency.wrap(token),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            spacing,
            IHooks(address(darwinFeeHook))
        );
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || !seeding) revert Unauthorized();
        (PoolKey memory key, uint128 liquidity, bytes32 salt) = abi.decode(data, (PoolKey, uint128, bytes32));
        (BalanceDelta delta,) = poolManager.modifyLiquidity(
            key,
            ModifyLiquidityParams(
                TickMath.minUsableTick(key.tickSpacing),
                TickMath.maxUsableTick(key.tickSpacing),
                int256(uint256(liquidity)),
                salt
            ),
            ""
        );
        uint256 amount0 = uint256(-int256(delta.amount0()));
        uint256 amount1 = uint256(-int256(delta.amount1()));
        _settle(key.currency0, amount0);
        _settle(key.currency1, amount1);
        return abi.encode(amount0, amount1);
    }

    function _settle(Currency currency, uint256 amount) private {
        if (currency.isAddressZero()) {
            poolManager.settle{value: amount}();
        } else {
            poolManager.sync(currency);
            currency.transfer(address(poolManager), amount);
            poolManager.settle();
        }
    }

    receive() external payable {}
}
