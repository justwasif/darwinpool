// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ContinuousClearingAuctionFactory} from "continuous-clearing-auction/ContinuousClearingAuctionFactory.sol";
import {
    AuctionParameters,
    IContinuousClearingAuction
} from "continuous-clearing-auction/interfaces/IContinuousClearingAuction.sol";
import {SpeciationLauncher} from "../src/SpeciationLauncher.sol";
import {StrategyShareToken} from "../src/StrategyShareToken.sol";
import {DarwinFeeHook} from "../src/DarwinFeeHook.sol";
import {FleetController} from "../src/FleetController.sol";
import {QuoteVerifier as Q} from "../src/QuoteVerifier.sol";

import {
    DeployPermit2
} from "../lib/continuous-clearing-auction/lib/v4-periphery/lib/permit2/test/utils/DeployPermit2.sol";

interface IPermitApproval {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

contract LaunchCurrency is ERC20 {
    constructor() ERC20("Capital", "CAP") {
        _mint(msg.sender, 1e30);
    }
}

contract SpeciationLauncherTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for PoolManager;
    uint256 constant Q96 = 1 << 96;
    uint256 constant SIGNER_KEY = 54321;
    bytes32 constant PARENT = keccak256("parent");
    bytes32 constant CHILD = keccak256("child");
    address alice = address(0xa11ce);
    address bob = address(0xb0b);
    address capital = address(0xcafe);
    PoolManager manager;
    FleetController fleet;
    DarwinFeeHook hook;
    SpeciationLauncher launcher;
    ContinuousClearingAuctionFactory factory;

    function setUp() public {
        vm.roll(100);
        vm.warp(1000);
        vm.deal(address(this), 1e30);
        manager = new PoolManager(address(this));
        fleet = new FleetController(address(this));
        fleet.registerAgent(PARENT, vm.addr(123), address(this));
        uint160 flags = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
            | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
        (, bytes32 salt) = HookMiner.find(
            address(this),
            flags,
            type(DarwinFeeHook).creationCode,
            abi.encode(manager, fleet, address(this), uint16(10))
        );
        hook = new DarwinFeeHook{salt: salt}(manager, fleet, address(this), 10);
        factory = new ContinuousClearingAuctionFactory();
        launcher = new SpeciationLauncher(manager, hook, fleet, factory, address(this));
        fleet.setOperator(address(launcher), true);
    }

    function params(Currency currency, uint256 price) internal view returns (SpeciationLauncher.LaunchParams memory p) {
        AuctionParameters memory config = AuctionParameters(
            Currency.unwrap(currency),
            address(launcher),
            address(launcher),
            100,
            110,
            110,
            price,
            address(0),
            price,
            1,
            abi.encodePacked(uint24(1e6), uint40(10))
        );
        p = SpeciationLauncher.LaunchParams(
            PARENT,
            CHILD,
            vm.addr(SIGNER_KEY),
            "Child",
            "CHD",
            1000e18,
            100e18,
            capital,
            8000,
            60,
            abi.encode(config),
            keccak256("salt")
        );
    }

    function bid(IContinuousClearingAuction auction, Currency currency, address bidder, uint128 amount, uint256 price)
        internal
        returns (uint256 id)
    {
        if (currency.isAddressZero()) {
            vm.deal(bidder, amount);
            vm.prank(bidder);
            id = auction.submitBid{value: amount}(price * 4, amount, bidder, "");
        } else {
            address permit2 = new DeployPermit2().run();
            currency.transfer(bidder, amount);
            vm.startPrank(bidder);
            ERC20(Currency.unwrap(currency)).approve(permit2, amount);
            IPermitApproval(permit2)
                .approve(Currency.unwrap(currency), address(auction), type(uint160).max, type(uint48).max);
            id = auction.submitBid(price * 4, amount, bidder, "");
            vm.stopPrank();
        }
    }

    function ended(Currency currency, uint256 price, uint128 unit)
        internal
        returns (StrategyShareToken token, IContinuousClearingAuction auction)
    {
        (token, auction) = launcher.launchSpeciation(params(currency, price));
        assertEq(token.totalSupply(), 1100e18);
        assertEq(fleet.rebateRecipient(CHILD), address(token));
        (, uint64 generation, bytes32 parent, FleetController.Status status,) = fleet.agents(CHILD);
        assertEq(generation, 1);
        assertEq(parent, PARENT);
        assertEq(uint256(status), uint256(FleetController.Status.Alive));
        uint256 a = bid(auction, currency, alice, 100 * unit, price);
        uint256 b = bid(auction, currency, bob, 200 * unit, price);
        vm.roll(111);
        auction.checkpoint();
        assertTrue(auction.isGraduated());
        auction.exitBid(a);
        auction.exitBid(b);
        auction.claimTokens(a);
        auction.claimTokens(b);
        assertApproxEqAbs(token.balanceOf(alice), uint256(100) * unit * Q96 / price, 2);
        assertApproxEqAbs(token.balanceOf(bob), uint256(200) * unit * Q96 / price, 2);
    }

    function flow(Currency currency, uint256 price, uint128 unit) internal {
        (StrategyShareToken token, IContinuousClearingAuction auction) = ended(currency, price, unit);
        uint256 raised = auction.currencyRaised();
        uint256 capitalBefore = currency.balanceOf(capital);
        vm.recordLogs();
        launcher.finalizeSpeciation(CHILD);
        (PoolKey memory key, uint160 expected) = launcher.poolKeyAndPrice(address(token), currency, 60, price);
        (uint160 actual,,, uint24 fee) = manager.getSlot0(key.toId());
        assertEq(actual, expected);
        assertEq(fee, 0);
        assertGt(manager.getLiquidity(key.toId()), 0);
        assertGe(currency.balanceOf(capital) - capitalBefore, raised * 8000 / 10_000);
        assertEq(currency.balanceOf(address(launcher)), 0);
        assertEq(token.balanceOf(address(launcher)), 0);
        assertLe(token.balanceOf(address(auction)), 2, "CCA allocation rounding dust");
        vm.expectRevert(SpeciationLauncher.AlreadyFinalized.selector);
        launcher.finalizeSpeciation(CHILD);
        PoolSwapTest router = new PoolSwapTest(manager);
        // Sell claimed shares so the rebate is denominated in the fundraising currency.
        vm.prank(alice);
        assertTrue(token.transfer(address(this), 1e18));
        token.approve(address(router), type(uint256).max);
        bool zeroForOne = Currency.unwrap(key.currency0) == address(token);
        Q.RiskQuote memory q = Q.RiskQuote(
            CHILD, PoolId.unwrap(key.toId()), 100, 20, 30, 4500, uint64(block.timestamp + 60), keccak256("reason")
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, Q.hashTypedData(q, block.chainid, address(hook)));
        vm.recordLogs();
        router.swap(
            key,
            SwapParams(
                zeroForOne, -int256(1e18), zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            ),
            PoolSwapTest.TestSettings(false, false),
            abi.encode(q, abi.encodePacked(r, s, v))
        );
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool feeSeen;
        for (uint256 i; i < logs.length; i++) {
            if (
                logs[i].emitter == address(manager)
                    && logs[i].topics[0]
                        == keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")
            ) {
                (,,,,, uint24 applied) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                assertEq(applied, 4500);
                feeSeen = true;
            }
        }
        assertTrue(feeSeen);
        uint256 rebate = hook.claimableRebates(address(token), currency);
        assertGt(rebate, 0);
        token.syncRebates(currency);
        assertEq(hook.claimableRebates(address(token), currency), 0);
        uint256 acc = rebate * token.PRECISION() / token.totalSupply();
        uint256 aliceExpected = token.balanceOf(alice) * acc / token.PRECISION();
        uint256 bobExpected = token.balanceOf(bob) * acc / token.PRECISION();
        assertGt(aliceExpected, 0);
        assertGt(bobExpected, 0);
        uint256 beforeA = currency.balanceOf(alice);
        uint256 beforeB = currency.balanceOf(bob);
        vm.prank(alice);
        token.claimRebate(currency);
        vm.prank(bob);
        token.claimRebate(currency);
        assertEq(currency.balanceOf(alice) - beforeA, aliceExpected);
        assertEq(currency.balanceOf(bob) - beforeB, bobExpected);
        assertEq(token.pendingRebate(alice, currency), 0);
    }

    function testEndToEndNative() public {
        flow(Currency.wrap(address(0)), Q96, 1e18);
    }

    function testEndToEndERC20() public {
        flow(Currency.wrap(address(new LaunchCurrency())), Q96, 1e18);
    }

    function testEndToEndUSDCUnits() public {
        flow(Currency.wrap(address(new LaunchCurrency())), Q96 / 1e12, 1e6);
    }

    function testAccessControlAndReadiness() public {
        SpeciationLauncher.LaunchParams memory p = params(Currency.wrap(address(0)), Q96);
        vm.prank(alice);
        vm.expectRevert(SpeciationLauncher.Unauthorized.selector);
        launcher.launchSpeciation(p);
        vm.prank(alice);
        vm.expectRevert(SpeciationLauncher.Unauthorized.selector);
        launcher.finalizeSpeciation(CHILD);
        vm.expectRevert();
        launcher.unlockCallback("");
        fleet.setOperator(address(launcher), false);
        vm.expectRevert(SpeciationLauncher.InvalidConfiguration.selector);
        launcher.launchSpeciation(p);
        fleet.setOperator(address(launcher), true);
        launcher.setOperator(alice, true);
        vm.prank(alice);
        launcher.launchSpeciation(p);
        vm.expectRevert(SpeciationLauncher.AuctionNotReady.selector);
        launcher.finalizeSpeciation(CHILD);
        vm.roll(111);
        vm.expectRevert(SpeciationLauncher.AuctionNotReady.selector);
        launcher.finalizeSpeciation(CHILD);
        vm.prank(alice);
        vm.expectRevert();
        launcher.setOperator(bob, true);
    }

    function testInvalidConfigAndDuplicateChild() public {
        SpeciationLauncher.LaunchParams memory p = params(Currency.wrap(address(0)), Q96);
        p.capitalBps = 10000;
        vm.expectRevert(SpeciationLauncher.InvalidConfiguration.selector);
        launcher.launchSpeciation(p);
        p.capitalBps = 8000;
        p.tickSpacing = 0;
        vm.expectRevert(SpeciationLauncher.InvalidConfiguration.selector);
        launcher.launchSpeciation(p);
        p.tickSpacing = 60;
        launcher.launchSpeciation(p);
        vm.expectRevert(SpeciationLauncher.InvalidConfiguration.selector);
        launcher.launchSpeciation(p);
    }

    function testPriceBothOrderings() public view {
        (, uint160 a) = launcher.poolKeyAndPrice(address(1), Currency.wrap(address(2)), 60, 4 * Q96);
        (, uint160 b) = launcher.poolKeyAndPrice(address(2), Currency.wrap(address(1)), 60, 4 * Q96);
        assertEq(a, 2 * Q96);
        assertEq(b, Q96 / 2);
    }

    function testEndToEndERC20Token0() public {
        LaunchCurrency original = new LaunchCurrency();
        address high = address(type(uint160).max - 1);
        vm.etch(high, address(original).code);
        deal(high, address(this), 1e30);
        flow(Currency.wrap(high), Q96, 1e18);
    }

    function testFuzzPriceSquare(uint64 raw, bool invert) public view {
        uint256 root = uint256(raw) % 10000 + 1;
        uint256 price = root * root * Q96;
        (, uint160 sqrtPrice) = launcher.poolKeyAndPrice(
            invert ? address(2) : address(1), Currency.wrap(invert ? address(1) : address(2)), 60, price
        );
        if (!invert) assertEq(uint256(sqrtPrice), root * Q96);
        else assertApproxEqAbs(uint256(sqrtPrice), Q96 / root, root);
    }

    receive() external payable {}
}
