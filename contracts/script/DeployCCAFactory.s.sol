// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Script, console2} from "forge-std/Script.sol";
import {ContinuousClearingAuctionFactory} from "continuous-clearing-auction/ContinuousClearingAuctionFactory.sol";

contract DeployCCAFactory is Script {
    function run() external returns (address factory) {
        factory = vm.envOr("CCA_FACTORY", address(0));
        if (factory != address(0)) {
            require(factory.code.length != 0, "CCA factory has no code");
            return factory;
        }
        vm.startBroadcast();
        factory = address(new ContinuousClearingAuctionFactory());
        vm.stopBroadcast();
        console2.log("CCA_FACTORY", factory);
    }
}
