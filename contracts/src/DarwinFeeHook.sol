// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "@uniswap/v4-periphery/src/utils/BaseHook.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {QuoteVerifier} from "./QuoteVerifier.sol";
import {FleetController} from "./FleetController.sol";

contract DarwinFeeHook is BaseHook, Ownable, ReentrancyGuard {
    using PoolIdLibrary for PoolKey;

    FleetController public immutable fleet;
    uint16 public rebateBps;
    uint16 public constant MAX_REBATE_BPS = 100;
    bytes32 private activeAgent;
    mapping(address => mapping(Currency => uint256)) public claimableRebates;
    enum RejectionReason {
        Malformed,
        InvalidSignature,
        Expired,
        WrongPool,
        Ineligible,
        Pruned
    }
    error DynamicFeeRequired();
    error InvalidRebate();
    error InvalidFleet();
    event QuoteApplied(bytes32 indexed agentNode, PoolId indexed poolId, uint24 feePips, uint256 toxicityBps);
    event QuoteRejected(address indexed signer, RejectionReason reason);
    event RebateAccrued(
        bytes32 indexed agentNode, address indexed recipient, Currency indexed currency, uint256 amount
    );
    event RebateClaimed(address indexed recipient, Currency indexed currency, uint256 amount);
    event RebateBpsSet(uint16 rebateBps);

    constructor(IPoolManager manager, FleetController controller, address initialOwner, uint16 initialRebateBps)
        BaseHook(manager)
        Ownable(initialOwner)
    {
        if (address(controller).code.length == 0) revert InvalidFleet();
        fleet = controller;
        _setRebateBps(initialRebateBps);
    }

    function getHookPermissions() public pure override returns (Hooks.Permissions memory p) {
        p.beforeInitialize = true;
        p.beforeSwap = true;
        p.afterSwap = true;
        p.afterSwapReturnDelta = true;
    }

    function setRebateBps(uint16 value) external onlyOwner {
        _setRebateBps(value);
    }

    function _setRebateBps(uint16 value) internal {
        if (value > MAX_REBATE_BPS) revert InvalidRebate();
        rebateBps = value;
        emit RebateBpsSet(value);
    }

    function _beforeInitialize(address, PoolKey calldata key, uint160) internal pure override returns (bytes4) {
        if (key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG) revert DynamicFeeRequired();
        return IHooks.beforeInitialize.selector;
    }

    function decodeQuote(bytes calldata data) external pure returns (QuoteVerifier.RiskQuote memory, bytes memory) {
        return abi.decode(data, (QuoteVerifier.RiskQuote, bytes));
    }

    function _beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata data)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        activeAgent = bytes32(0);
        if (key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG) revert DynamicFeeRequired();
        uint24 fee = QuoteVerifier.DEFAULT_FEE_PIPS;
        if (data.length == 0) return _feeResult(fee);
        // Canonical encoding is 8 static words, a bytes offset, a length, and 96 padded signature bytes.
        if (data.length != 416) {
            emit QuoteRejected(address(0), RejectionReason.Malformed);
            return _feeResult(fee);
        }
        try this.decodeQuote(data) returns (QuoteVerifier.RiskQuote memory quote, bytes memory signature) {
            address signer = QuoteVerifier.recoverSigner(quote, signature, block.chainid, address(this));
            if (signer == address(0)) {
                emit QuoteRejected(signer, RejectionReason.InvalidSignature);
                // Quote validity deliberately uses the chain timestamp.
                // forge-lint: disable-next-line(block-timestamp)
            } else if (block.timestamp > quote.validUntil) {
                emit QuoteRejected(signer, RejectionReason.Expired);
            } else if (quote.poolId != PoolId.unwrap(key.toId())) {
                emit QuoteRejected(signer, RejectionReason.WrongPool);
            } else if (!fleet.isAgentQuoteEligible(quote.agentNode, signer)) {
                (,,, FleetController.Status status,) = fleet.agents(quote.agentNode);
                emit QuoteRejected(
                    signer,
                    status == FleetController.Status.Pruned ? RejectionReason.Pruned : RejectionReason.Ineligible
                );
            } else {
                fee = QuoteVerifier.clampFee(quote.recommendedFeePips);
                activeAgent = quote.agentNode;
                emit QuoteApplied(quote.agentNode, key.toId(), fee, quote.toxicityBps);
            }
        } catch {
            emit QuoteRejected(address(0), RejectionReason.Malformed);
        }
        return _feeResult(fee);
    }

    function _feeResult(uint24 fee) private pure returns (bytes4, BeforeSwapDelta, uint24) {
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function _afterSwap(address, PoolKey calldata key, SwapParams calldata params, BalanceDelta delta, bytes calldata)
        internal
        override
        returns (bytes4, int128)
    {
        bytes32 node = activeAgent;
        activeAgent = bytes32(0);
        if (node == bytes32(0)) return (IHooks.afterSwap.selector, 0);
        bool currency0Unspecified = (params.amountSpecified < 0) != params.zeroForOne;
        int128 unspecifiedDelta = currency0Unspecified ? delta.amount0() : delta.amount1();
        // Only exact-input swaps have an unspecified output. Exact-output input is never surcharged.
        if (unspecifiedDelta <= 0) return (IHooks.afterSwap.selector, 0);
        // The positive int128 delta fits uint128, and then uint256.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 amount = uint256(uint128(unspecifiedDelta)) * rebateBps / 10_000;
        if (amount == 0) return (IHooks.afterSwap.selector, 0);
        Currency currency = currency0Unspecified ? key.currency0 : key.currency1;
        address recipient = fleet.rebateRecipient(node);
        claimableRebates[recipient][currency] += amount;
        poolManager.take(currency, address(this), amount);
        emit RebateAccrued(node, recipient, currency, amount);
        // Rebate is capped at 1% of a positive int128 output.
        // forge-lint: disable-next-line(unsafe-typecast)
        return (IHooks.afterSwap.selector, int128(uint128(amount)));
    }

    function claim(Currency currency) external nonReentrant {
        uint256 amount = claimableRebates[msg.sender][currency];
        claimableRebates[msg.sender][currency] = 0;
        currency.transfer(msg.sender, amount);
        emit RebateClaimed(msg.sender, currency, amount);
    }

    receive() external payable {}
}
