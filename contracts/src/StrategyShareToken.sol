// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {DarwinFeeHook} from "./DarwinFeeHook.sol";

contract StrategyShareToken is ERC20, ReentrancyGuard {
    uint256 public constant PRECISION = 1e27;
    bytes32 public immutable agentNode;
    uint64 public immutable generation;
    DarwinFeeHook public immutable hook;
    mapping(Currency => uint256) public accRewardPerShare;
    mapping(Currency => bool) private tracked;
    Currency[] private currencies;
    mapping(address => mapping(Currency => uint256)) private paidIndex;
    mapping(address => mapping(Currency => uint256)) private accruedScaled;

    error InvalidConfiguration();
    event RebatesSynced(Currency indexed currency, uint256 amount);
    event ShareholderRebateClaimed(address indexed account, Currency indexed currency, uint256 amount);

    constructor(
        string memory name_,
        string memory symbol_,
        bytes32 node_,
        uint64 generation_,
        DarwinFeeHook hook_,
        address recipient,
        uint256 supply
    ) ERC20(name_, symbol_) {
        if (node_ == bytes32(0) || address(hook_).code.length == 0 || supply == 0 || supply > 1e36) revert InvalidConfiguration();
        agentNode = node_;
        generation = generation_;
        hook = hook_;
        _mint(recipient, supply);
    }

    function syncRebates(Currency currency) external nonReentrant {
        uint256 beforeBalance = currency.balanceOfSelf();
        hook.claim(currency);
        uint256 amount = currency.balanceOfSelf() - beforeBalance;
        if (amount != 0) {
            if (!tracked[currency]) {
                tracked[currency] = true;
                currencies.push(currency);
            }
            accRewardPerShare[currency] += Math.mulDiv(amount, PRECISION, totalSupply());
        }
        emit RebatesSynced(currency, amount);
    }

    function pendingRebate(address account, Currency currency) public view returns (uint256) {
        return (accruedScaled[account][currency]
                + balanceOf(account)
                * (accRewardPerShare[currency] - paidIndex[account][currency])) / PRECISION;
    }

    function claimRebate(Currency currency) external nonReentrant {
        _settle(msg.sender, currency);
        uint256 amount = accruedScaled[msg.sender][currency] / PRECISION;
        accruedScaled[msg.sender][currency] -= amount * PRECISION;
        currency.transfer(msg.sender, amount);
        emit ShareholderRebateClaimed(msg.sender, currency, amount);
    }

    function _settle(address account, Currency currency) private {
        uint256 index = accRewardPerShare[currency];
        accruedScaled[account][currency] += balanceOf(account) * (index - paidIndex[account][currency]);
        paidIndex[account][currency] = index;
    }

    function _update(address from, address to, uint256 amount) internal override {
        for (uint256 i; i < currencies.length; ++i) {
            if (from != address(0)) _settle(from, currencies[i]);
            if (to != address(0) && to != from) _settle(to, currencies[i]);
        }
        super._update(from, to, amount);
    }

    receive() external payable {}
}
