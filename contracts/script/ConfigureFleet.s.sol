// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Script, console2} from "forge-std/Script.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary, PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {FleetController} from "../src/FleetController.sol";

contract ConfigureFleet is Script {
    using PoolIdLibrary for PoolKey;

    function node(string memory label) public pure returns (bytes32) {
        bytes32 eth = keccak256(abi.encodePacked(bytes32(0), keccak256("eth")));
        bytes32 root = keccak256(abi.encodePacked(eth, keccak256("darwinpool")));
        bytes32 fleetNode = keccak256(abi.encodePacked(root, keccak256("fleet")));
        return keccak256(abi.encodePacked(fleetNode, keccak256(bytes(label))));
    }

    function run() external {
        FleetController fleet = FleetController(vm.envAddress("FLEET_CONTROLLER"));
        IPoolManager manager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        address a = vm.envAddress("FLAGSHIP_CURRENCY_A");
        address b = vm.envAddress("FLAGSHIP_CURRENCY_B");
        require(a != b, "Identical currencies");
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        PoolKey memory key = PoolKey(
            Currency.wrap(c0),
            Currency.wrap(c1),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            60,
            IHooks(vm.envAddress("DARWIN_FEE_HOOK"))
        );
        uint160 sqrtPrice = SafeCast.toUint160(vm.envUint("FLAGSHIP_SQRT_PRICE_X96"));
        vm.startBroadcast(vm.envAddress("EVOLUTION_OPERATOR"));
        _register(fleet, "momentum-01", "MOMENTUM_SIGNER", "MOMENTUM_REBATE_RECIPIENT");
        _register(fleet, "meanrev-02", "MEANREV_SIGNER", "MEANREV_REBATE_RECIPIENT");
        _register(fleet, "naive-03", "NAIVE_SIGNER", "NAIVE_REBATE_RECIPIENT");
        manager.initialize(key, sqrtPrice);
        vm.stopBroadcast();
        console2.logBytes32(PoolId.unwrap(key.toId()));
    }

    function _register(FleetController fleet, string memory label, string memory signerKey, string memory recipientKey)
        private
    {
        bytes32 agentNode = node(label);
        address signer = vm.envAddress(signerKey);
        address recipient = vm.envAddress(recipientKey);
        (address existing,,,, address rebate) = fleet.agents(agentNode);
        if (existing == address(0)) fleet.registerAgent(agentNode, signer, recipient);
        else require(existing == signer && rebate == recipient, "Existing agent differs");
    }
}
