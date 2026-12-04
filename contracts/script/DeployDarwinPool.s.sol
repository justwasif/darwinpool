// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {
    IContinuousClearingAuctionFactory
} from "continuous-clearing-auction/interfaces/IContinuousClearingAuctionFactory.sol";
import {FleetController} from "../src/FleetController.sol";
import {DarwinFeeHook} from "../src/DarwinFeeHook.sol";
import {SpeciationLauncher} from "../src/SpeciationLauncher.sol";

contract DeployDarwinPool is Script {
    function run() external returns (FleetController fleet, DarwinFeeHook hook, SpeciationLauncher launcher) {
        address operator = vm.envAddress("EVOLUTION_OPERATOR");
        IPoolManager manager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        IContinuousClearingAuctionFactory factory = IContinuousClearingAuctionFactory(vm.envAddress("CCA_FACTORY"));
        vm.startBroadcast(operator);
        fleet = new FleetController(operator);
        uint160 flags = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
            | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
        (address expected, bytes32 salt) = HookMiner.find(
            CREATE2_FACTORY, flags, type(DarwinFeeHook).creationCode, abi.encode(manager, fleet, operator, uint16(10))
        );
        hook = new DarwinFeeHook{salt: salt}(manager, fleet, operator, 10);
        require(address(hook) == expected, "CREATE2 address mismatch");
        launcher = new SpeciationLauncher(manager, hook, fleet, factory, operator);
        fleet.setOperator(address(launcher), true);
        vm.stopBroadcast();
        console2.log("FLEET_CONTROLLER", address(fleet));
        console2.log("DARWIN_FEE_HOOK", address(hook));
        console2.log("SPECIATION_LAUNCHER", address(launcher));
    }
}
