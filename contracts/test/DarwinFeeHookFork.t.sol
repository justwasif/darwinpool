// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {DarwinFeeHook} from "../src/DarwinFeeHook.sol";
import {ENSv2FleetRoleAdapter} from "../src/ENSv2FleetRoleAdapter.sol";
import {FleetController} from "../src/FleetController.sol";

import {QuoteVerifier} from "../src/QuoteVerifier.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";

contract DarwinFeeHookForkTest is Test {
    event QuoteApplied(bytes32 indexed agentNode, PoolId indexed poolId, uint24 feePips, uint256 toxicityBps);
    event QuoteRejected(address indexed signer, DarwinFeeHook.RejectionReason reason);

    function testSepoliaPoolManager() public {
        string memory rpc = vm.envOr("SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 11155111);
        IPoolManager manager = IPoolManager(0xE03A1074c86CFeDd5C142C4F04F1a1536e203543);
        assertGt(address(manager).code.length, 0);
        FleetController fleet = new FleetController(address(this));
        uint160 flags = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
            | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
        (address expected, bytes32 salt) = HookMiner.find(
            address(this),
            flags,
            type(DarwinFeeHook).creationCode,
            abi.encode(manager, fleet, address(this), uint16(10))
        );
        DarwinFeeHook hook = new DarwinFeeHook{salt: salt}(manager, fleet, address(this), 10);
        assertEq(address(hook), expected);
        PoolKey memory key = PoolKey(
            Currency.wrap(address(0)),
            Currency.wrap(address(0x123456)),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            60,
            IHooks(address(hook))
        );
        assertEq(manager.initialize(key, uint160(1 << 96)), 0);
    }

    function _namehash(string memory a, string memory b, string memory c, string memory d)
        internal
        pure
        returns (bytes32 node)
    {
        node = keccak256(abi.encodePacked(bytes32(0), keccak256(bytes(d))));
        node = keccak256(abi.encodePacked(node, keccak256(bytes(c))));
        node = keccak256(abi.encodePacked(node, keccak256(bytes(b))));
        node = keccak256(abi.encodePacked(node, keccak256(bytes(a))));
    }

    function testDeployedHookLiveAgentAndPrunedThrowaway() public {
        string memory rpc = vm.envOr("SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 11155111);
        address fleetAddr = 0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F;
        address hookAddr = 0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4;
        address managerAddr = 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543;
        assertGt(fleetAddr.code.length, 0);
        assertGt(hookAddr.code.length, 0);
        assertGt(managerAddr.code.length, 0);

        FleetController fleet = FleetController(fleetAddr);
        assertTrue(address(fleet.ensRegistry()) != address(0));
        assertTrue(address(fleet.ensResolver()) != address(0));

        bytes32 meanrevNode = _namehash("meanrev-02", "fleet", "darwinpool", "eth");
        address meanrevSigner = 0x7Af6494eDBD37176C01fADdd1E5eE2Cb41675A57;
        assertTrue(
            fleet.isAgentQuoteEligible(
                _namehash("momentum-01", "fleet", "darwinpool", "eth"), 0xb474f3fEE421D8b8eC11d84C9B9675cCadDC283f
            )
        );
        assertTrue(fleet.isAgentQuoteEligible(meanrevNode, meanrevSigner));
        assertTrue(
            fleet.isAgentQuoteEligible(
                _namehash("naive-03", "fleet", "darwinpool", "eth"), 0x647Cd73b4640453F6576Db4306B8da5Ca4B60ff8
            )
        );

        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: 60,
            hooks: IHooks(hookAddr)
        });
        assertEq(
            PoolId.unwrap(PoolIdLibrary.toId(key)),
            0x3627db593b0de04f6101937aba8624189eb2001537a61fd0ca50660c37f82a66
        );

        uint256 liveKey = vm.envOr("MEANREV_02_SEPOLIA_SIGNER_PRIVATE_KEY", uint256(0));
        if (liveKey != 0) {
            assertEq(vm.addr(liveKey), meanrevSigner);
            bytes memory liveData = _signedQuote(key, meanrevNode, 4200, 350, liveKey, hookAddr);
            vm.expectEmit(true, true, false, true, hookAddr);
            emit QuoteApplied(meanrevNode, PoolIdLibrary.toId(key), 4200, 350);
            uint24 liveFee = _swap(hookAddr, managerAddr, key, liveData);
            assertEq(liveFee, 4200 | LPFeeLibrary.OVERRIDE_FEE_FLAG);
        }

        _throwawayFlow(fleet, key, hookAddr, managerAddr);
    }

    function _throwawayFlow(FleetController fleet, PoolKey memory key, address hookAddr, address managerAddr) internal {
        uint256 throwawayKey = 0xA11CE5EED;
        address throwawaySigner = vm.addr(throwawayKey);
        bytes32 throwawayNode = _namehash("throwaway-99", "fleet", "darwinpool", "eth");
        address fleetOwner = fleet.owner();
        ENSv2FleetRoleAdapter adapter = ENSv2FleetRoleAdapter(address(fleet.ensRegistry()));
        address userRegistry = address(adapter.fleetRegistry());

        vm.startPrank(fleetOwner);
        (bool ok,) = userRegistry.call(
            abi.encodeWithSignature(
                "register(string,address,address,address,uint256,uint64)",
                "throwaway-99",
                fleetOwner,
                address(0),
                address(fleet.ensResolver()),
                0x1111111111111111111111111111111111111111111111111111111111111111,
                uint64(block.timestamp + 365 days)
            )
        );
        assertTrue(ok);
        uint256 tokenId = adapter.fleetRegistry().findTokenId("throwaway-99");
        (ok,) = userRegistry.call(
            abi.encodeWithSignature(
                "grantRoles(uint256,uint256,address)", tokenId, fleet.signerRole(), throwawaySigner
            )
        );
        assertTrue(ok);
        adapter.bindLabel("throwaway-99");
        (ok,) = address(fleet.ensResolver())
            .call(abi.encodeWithSignature("setText(bytes32,string,string)", throwawayNode, "darwinpool.status", "alive"));
        assertTrue(ok);
        fleet.registerAgent(throwawayNode, throwawaySigner, fleetOwner);
        vm.stopPrank();
        assertTrue(fleet.isAgentQuoteEligible(throwawayNode, throwawaySigner));

        bytes memory data = _signedQuote(key, throwawayNode, 5500, 400, throwawayKey, hookAddr);
        vm.expectEmit(true, true, false, true, hookAddr);
        emit QuoteApplied(throwawayNode, PoolIdLibrary.toId(key), 5500, 400);
        assertEq(_swap(hookAddr, managerAddr, key, data), 5500 | LPFeeLibrary.OVERRIDE_FEE_FLAG);

        vm.prank(fleetOwner);
        fleet.pruneAgent(throwawayNode, keccak256("fork-prune-throwaway"));
        assertFalse(fleet.isAgentQuoteEligible(throwawayNode, throwawaySigner));

        vm.expectEmit(true, false, false, true, hookAddr);
        emit QuoteRejected(throwawaySigner, DarwinFeeHook.RejectionReason.Pruned);
        assertEq(
            _swap(hookAddr, managerAddr, key, data), QuoteVerifier.DEFAULT_FEE_PIPS | LPFeeLibrary.OVERRIDE_FEE_FLAG
        );
    }

    function _signedQuote(
        PoolKey memory key,
        bytes32 node,
        uint24 feePips,
        uint256 toxicityBps,
        uint256 pk,
        address hookAddr
    ) internal view returns (bytes memory) {
        QuoteVerifier.RiskQuote memory q = QuoteVerifier.RiskQuote({
            agentNode: node,
            poolId: PoolId.unwrap(PoolIdLibrary.toId(key)),
            toxicityBps: toxicityBps,
            expectedSlippageBps: 0,
            volatility1hBps: 0,
            recommendedFeePips: feePips,
            validUntil: uint64(block.timestamp + 120),
            reasoningHash: bytes32(0)
        });
        bytes32 digest = QuoteVerifier.hashTypedData(q, block.chainid, hookAddr);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encode(q, abi.encodePacked(r, s, v));
    }

    function _swap(address hookAddr, address managerAddr, PoolKey memory key, bytes memory hookData)
        internal
        returns (uint24 fee)
    {
        vm.prank(managerAddr);
        bytes4 sel;
        (sel,, fee) = IHooks(hookAddr)
            .beforeSwap(address(this), key, SwapParams(true, -1e15, TickMath.MIN_SQRT_PRICE + 1), hookData);
        assertEq(sel, IHooks.beforeSwap.selector);
    }
}
