// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Test} from "forge-std/Test.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {StrategyShareToken} from "../src/StrategyShareToken.sol";
import {DarwinFeeHook} from "../src/DarwinFeeHook.sol";

contract RebateSource {
    mapping(address => mapping(Currency => uint256)) public rewards;

    function credit(address account, Currency currency, uint256 amount) external {
        rewards[account][currency] += amount;
    }

    function claim(Currency currency) external {
        uint256 amount = rewards[msg.sender][currency];
        rewards[msg.sender][currency] = 0;
        currency.transfer(msg.sender, amount);
    }
    receive() external payable {}
}

contract RebateToken is ERC20 {
    constructor() ERC20("Reward", "RWD") {
        _mint(msg.sender, 1e36);
    }
}

contract StrategyShareTokenTest is Test {
    StrategyShareToken shares;
    RebateSource source;
    Currency reward;
    address alice = address(0xa11ce);
    address bob = address(0xb0b);

    function setUp() public {
        source = new RebateSource();
        reward = Currency.wrap(address(new RebateToken()));
        shares = new StrategyShareToken(
            "Child", "CHD", keccak256("child"), 1, DarwinFeeHook(payable(address(source))), alice, 100e18
        );
        vm.deal(address(source), 1e30);
    }

    function sync(Currency currency, uint256 amount) internal {
        if (!currency.isAddressZero()) currency.transfer(address(source), amount);
        source.credit(address(shares), currency, amount);
        shares.syncRebates(currency);
    }

    function claim(address holder, Currency currency) internal returns (uint256 amount) {
        uint256 beforeBalance = currency.balanceOf(holder);
        vm.prank(holder);
        shares.claimRebate(currency);
        amount = currency.balanceOf(holder) - beforeBalance;
    }

    function scenario(Currency currency) internal {
        vm.prank(alice);
        assertTrue(shares.transfer(bob, 25e18));
        sync(currency, 1000e18);
        assertEq(shares.pendingRebate(alice, currency), 750e18);
        vm.prank(alice);
        assertTrue(shares.transfer(bob, 75e18));
        assertEq(claim(alice, currency), 750e18);
        assertEq(claim(bob, currency), 250e18);
        sync(currency, 400e18);
        assertEq(claim(bob, currency), 400e18);
        assertEq(claim(alice, currency), 0);
        assertEq(claim(bob, currency), 0);
        assertEq(currency.balanceOf(address(shares)), 0);
    }

    function testERC20TransfersAndClaims() public {
        scenario(reward);
    }

    function testNativeTransfersAndClaims() public {
        scenario(Currency.wrap(address(0)));
    }

    function testMultipleCurrenciesAndSelfTransfer() public {
        sync(reward, 300e18);
        sync(Currency.wrap(address(0)), 500e18);
        vm.prank(alice);
        assertTrue(shares.transfer(alice, 100e18));
        vm.prank(alice);
        assertTrue(shares.transfer(bob, 100e18));
        assertEq(claim(alice, reward), 300e18);
        assertEq(claim(alice, Currency.wrap(address(0))), 500e18);
        assertEq(claim(bob, reward), 0);
    }

    function testZeroSyncDoesNotDilute() public {
        shares.syncRebates(reward);
        sync(reward, 100e18);
        assertEq(claim(alice, reward), 100e18);
        assertEq(shares.agentNode(), keccak256("child"));
        assertEq(shares.generation(), 1);
    }

    function testFuzzConservation(uint256 seed, uint96 raw) public {
        uint256 amount = bound(raw, 1, 1e24);
        uint256 synced;
        uint256 claimed;
        for (uint256 i; i < 24; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            address from = seed % 2 == 0 ? alice : bob;
            address to = from == alice ? bob : alice;
            uint256 moved = seed % (shares.balanceOf(from) + 1);
            vm.prank(from);
            assertTrue(shares.transfer(to, moved));
            sync(reward, amount);
            synced += amount;
            claimed += claim(from, reward);
            assertLe(claimed, synced);
        }
        claimed += claim(alice, reward) + claim(bob, reward);
        assertLe(claimed, synced);
        assertEq(claimed + reward.balanceOf(address(shares)), synced);
        assertLe(synced - claimed, 26);
    }

    function testFractionalCarrySurvivesTransferAndClaims() public {
        vm.prank(alice);
        assertTrue(shares.transfer(bob, 50e18));
        sync(reward, 1);
        assertEq(claim(alice, reward), 0);
        vm.prank(alice);
        assertTrue(shares.transfer(bob, 50e18));
        sync(reward, 1);
        assertEq(claim(bob, reward), 1);
        assertEq(reward.balanceOf(address(shares)), 1);
        assertEq(claim(alice, reward), 0);
    }

    function testDirectDonationsAreNotDistributed() public {
        reward.transfer(address(shares), 100);
        sync(reward, 50);
        assertEq(claim(alice, reward), 50);
        assertEq(reward.balanceOf(address(shares)), 100);
    }
}
