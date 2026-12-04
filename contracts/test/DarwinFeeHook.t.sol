// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary, PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {DarwinFeeHook} from "../src/DarwinFeeHook.sol";
import {FleetController} from "../src/FleetController.sol";
import {QuoteVerifier as Q} from "../src/QuoteVerifier.sol";
import {ENSMock} from "./FleetController.t.sol";

contract TestToken is ERC20 {
    constructor() ERC20("Test", "TST") {
        _mint(msg.sender, 1e30);
    }
}

contract DarwinFeeHookTest is Test {
    using PoolIdLibrary for PoolKey;
    PoolManager manager;
    FleetController fleet;
    DarwinFeeHook hook;
    PoolSwapTest router;
    PoolModifyLiquidityTest liquidity;
    PoolKey key;
    address signer;
    bytes32 constant NODE = keccak256("agent");
    uint256 constant SIGNER_KEY = 12345;
    event QuoteApplied(bytes32 indexed agentNode, PoolId indexed poolId, uint24 feePips, uint256 toxicityBps);
    event QuoteRejected(address indexed signer, DarwinFeeHook.RejectionReason reason);

    function setUp() public virtual {
        vm.warp(1000);
        manager = new PoolManager(address(this));
        fleet = new FleetController(address(this));
        signer = vm.addr(SIGNER_KEY);
        fleet.registerAgent(NODE, signer, address(this));
        uint160 flags = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
            | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
        (address expected, bytes32 salt) = HookMiner.find(
            address(this),
            flags,
            type(DarwinFeeHook).creationCode,
            abi.encode(manager, fleet, address(this), uint16(10))
        );
        hook = new DarwinFeeHook{salt: salt}(manager, fleet, address(this), 10);
        assertEq(address(hook), expected);
        TestToken a = new TestToken();
        TestToken b = new TestToken();
        (address t0, address t1) = address(a) < address(b) ? (address(a), address(b)) : (address(b), address(a));
        key = PoolKey(Currency.wrap(t0), Currency.wrap(t1), LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(address(hook)));
        router = new PoolSwapTest(manager);
        liquidity = new PoolModifyLiquidityTest(manager);
        a.approve(address(router), type(uint256).max);
        b.approve(address(router), type(uint256).max);
        a.approve(address(liquidity), type(uint256).max);
        b.approve(address(liquidity), type(uint256).max);
        manager.initialize(key, uint160(1 << 96));
        liquidity.modifyLiquidity(key, ModifyLiquidityParams(-600, 600, 1e24, bytes32(0)), "");
    }

    function quote(uint24 fee) internal view returns (Q.RiskQuote memory) {
        return Q.RiskQuote(
            NODE, PoolId.unwrap(key.toId()), 100, 20, 30, fee, uint64(block.timestamp + 60), keccak256("reason")
        );
    }

    function encode(Q.RiskQuote memory q) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, Q.hashTypedData(q, block.chainid, address(hook)));
        return abi.encode(q, abi.encodePacked(r, s, v));
    }

    function swap(bytes memory data, bool zeroForOne, int256 amount) internal returns (BalanceDelta) {
        return router.swap(
            key,
            SwapParams(zeroForOne, amount, zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1),
            PoolSwapTest.TestSettings(false, false),
            data
        );
    }

    function assertSwapFee(bytes memory data, uint24 expectedFee) internal {
        vm.recordLogs();
        swap(data, true, -1e18);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; i++) {
            if (
                logs[i].emitter == address(manager)
                    && logs[i].topics[0]
                        == keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")
            ) {
                (,,,,, uint24 fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                assertEq(fee, expectedFee);
                found = true;
            }
        }
        assertTrue(found, "PoolManager Swap missing");
    }

    function testNoDataDefaultNoRebate() public {
        assertSwapFee("", 3000);
        assertEq(hook.claimableRebates(address(this), key.currency1), 0);
    }

    function testValidQuoteAccruesAndClaims() public {
        vm.expectEmit(true, true, false, true, address(hook));
        emit QuoteApplied(NODE, key.toId(), 4500, 100);
        assertSwapFee(encode(quote(4500)), 4500);
        uint256 amount = hook.claimableRebates(address(this), key.currency1);
        assertGt(amount, 0);
        uint256 beforeBalance = ERC20(Currency.unwrap(key.currency1)).balanceOf(address(this));
        hook.claim(key.currency1);
        assertEq(ERC20(Currency.unwrap(key.currency1)).balanceOf(address(this)), beforeBalance + amount);
        assertEq(hook.claimableRebates(address(this), key.currency1), 0);
        hook.claim(key.currency1);
    }

    function testPrunedAgentRejectsWithoutFurtherRebate() public {
        bytes memory data = encode(quote(4500));
        swap(data, true, -1e18);
        uint256 beforeRebate = hook.claimableRebates(address(this), key.currency1);
        assertGt(beforeRebate, 0);
        fleet.pruneAgent(NODE, keccak256("ENS prune"));
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(signer, DarwinFeeHook.RejectionReason.Pruned);
        assertSwapFee(data, 3000);
        assertEq(hook.claimableRebates(address(this), key.currency1), beforeRebate);
    }

    function testEACRevocationRejectsImmediately() public {
        ENSMock ens = new ENSMock();
        ens.setRole(NODE, signer, 8);
        ens.setStatus(NODE, "alive");
        fleet.configureENS(address(ens), address(ens), 8);
        bytes memory data = encode(quote(4500));
        swap(data, true, -1e18);
        uint256 beforeRebate = hook.claimableRebates(address(this), key.currency1);
        assertGt(beforeRebate, 0);
        ens.setRole(NODE, signer, 0);
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(signer, DarwinFeeHook.RejectionReason.Ineligible);
        assertSwapFee(data, 3000);
        assertEq(hook.claimableRebates(address(this), key.currency1), beforeRebate);
    }

    function testExpiredWrongPoolTamperedAndMalformed() public {
        Q.RiskQuote memory q = quote(4500);
        q.validUntil = uint64(block.timestamp - 1);
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(signer, DarwinFeeHook.RejectionReason.Expired);
        assertSwapFee(encode(q), 3000);
        q = quote(4500);
        q.poolId = keccak256("wrong pool");
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(signer, DarwinFeeHook.RejectionReason.WrongPool);
        assertSwapFee(encode(q), 3000);
        q = quote(4500);
        bytes memory data = encode(q);
        data[data.length - 32] = bytes1(uint8(0));
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(address(0), DarwinFeeHook.RejectionReason.InvalidSignature);
        assertSwapFee(data, 3000);
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(address(0), DarwinFeeHook.RejectionReason.Malformed);
        assertSwapFee(hex"1234", 3000);
        assertEq(hook.claimableRebates(address(this), key.currency1), 0);
    }

    function testFuzzClamping(uint24 fee) public {
        assertSwapFee(encode(quote(fee)), Q.clampFee(fee));
    }

    function testFuzzExpiry(uint64 expiry) public {
        Q.RiskQuote memory q = quote(4500);
        q.validUntil = expiry;
        // forge-lint: disable-next-line(block-timestamp)
        assertSwapFee(encode(q), expiry < block.timestamp ? 3000 : 4500);
        // forge-lint: disable-next-line(block-timestamp)
        assertEq(hook.claimableRebates(address(this), key.currency1) > 0, expiry >= block.timestamp);
    }

    function testReverseAndExactOutput() public {
        swap(encode(quote(500)), false, -1e18);
        assertGt(hook.claimableRebates(address(this), key.currency0), 0);
        uint256 beforeRebate = hook.claimableRebates(address(this), key.currency0);
        swap(encode(quote(500)), true, 1e18);
        assertEq(hook.claimableRebates(address(this), key.currency0), beforeRebate);
    }

    function testRejectStaticPoolAndBoundRebate() public {
        PoolKey memory staticKey = key;
        staticKey.fee = 3000;
        vm.expectRevert();
        manager.initialize(staticKey, uint160(1 << 96));
        vm.expectRevert(DarwinFeeHook.InvalidRebate.selector);
        hook.setRebateBps(101);
        hook.setRebateBps(0);
        swap(encode(quote(500)), true, -1e18);
        assertEq(hook.claimableRebates(address(this), key.currency1), 0);
    }

    function testNativeClaimAndAttributionReset() public {
        vm.deal(address(this), 1000 ether);
        key =
            PoolKey(Currency.wrap(address(0)), key.currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(address(hook)));
        manager.initialize(key, uint160(1 << 96));
        liquidity.modifyLiquidity{value: 100 ether}(key, ModifyLiquidityParams(-600, 600, 1e21, bytes32(0)), "");
        swap(encode(quote(4500)), false, -1e18);
        uint256 amount = hook.claimableRebates(address(this), key.currency0);
        assertGt(amount, 0);
        swap("", false, -1e18);
        assertEq(hook.claimableRebates(address(this), key.currency0), amount);
        uint256 balanceBefore = address(this).balance;
        hook.claim(key.currency0);
        assertEq(address(this).balance, balanceBefore + amount);
        assertEq(hook.claimableRebates(address(this), key.currency0), 0);
    }

    function testUnknownAgentAndExpiryBoundary() public {
        Q.RiskQuote memory q = quote(4500);
        q.agentNode = keccak256("unknown");
        vm.expectEmit(true, false, false, true, address(hook));
        emit QuoteRejected(signer, DarwinFeeHook.RejectionReason.Ineligible);
        assertSwapFee(encode(q), 3000);
        q = quote(4500);
        q.validUntil = uint64(block.timestamp);
        assertSwapFee(encode(q), 4500);
        uint256 amount = hook.claimableRebates(address(this), key.currency1);
        assertGt(amount, 0);
        bytes memory malformed = new bytes(416);
        assertSwapFee(malformed, 3000);
        assertEq(hook.claimableRebates(address(this), key.currency1), amount);
    }
    receive() external payable {}
}
