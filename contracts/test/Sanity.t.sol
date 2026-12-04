// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

contract SanityTest is Test {
    function testFuzz_addZeroPreservesValue(uint256 value) public pure {
        assertEq(value + 0, value);
    }

    function test_prankChangesCaller() public {
        address actor = makeAddr("caller");
        vm.prank(actor);
        assertEq(this.caller(), actor);
    }

    function caller() external view returns (address) {
        return msg.sender;
    }
}
