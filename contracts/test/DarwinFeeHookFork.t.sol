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
import {FleetController} from "../src/FleetController.sol";

contract DarwinFeeHookForkTest is Test {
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
}
