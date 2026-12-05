// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ENSv2FleetRoleAdapter, IENSv2UserRegistry} from "../src/ENSv2FleetRoleAdapter.sol";

contract MockENSv2UserRegistry is IENSv2UserRegistry {
    mapping(bytes32 => uint256) public tokenIds;
    mapping(uint256 => mapping(address => uint256)) public roles;

    function setTokenId(string calldata label, uint256 tokenId) external {
        tokenIds[keccak256(bytes(label))] = tokenId;
    }

    function setRoles(uint256 tokenId, address account, uint256 roleBitmap) external {
        roles[tokenId][account] = roleBitmap;
    }

    function findTokenId(string calldata label) external view returns (uint256) {
        return tokenIds[keccak256(bytes(label))];
    }

    function hasRoles(uint256 anyId, uint256 roleBitmap, address account) external view returns (bool) {
        return (roles[anyId][account] & roleBitmap) == roleBitmap;
    }
}

contract ENSv2FleetRoleAdapterTest is Test {
    bytes32 internal constant PARENT_NODE = keccak256("fleet.darwinpool.eth");
    uint256 internal constant ROLE_LIVE_SIGNER = 1 << 8;

    MockENSv2UserRegistry internal registry;
    ENSv2FleetRoleAdapter internal adapter;

    function setUp() public {
        registry = new MockENSv2UserRegistry();
        adapter = new ENSv2FleetRoleAdapter(address(registry), PARENT_NODE);
    }

    function testBindAndHasRolesDelegatesToRegistry() public {
        address signer = address(0xBEEF);
        uint256 tokenId = uint256(keccak256("momentum-01"));
        registry.setTokenId("momentum-01", tokenId);
        registry.setRoles(tokenId, signer, ROLE_LIVE_SIGNER);

        bytes32 expectedNode = keccak256(abi.encodePacked(PARENT_NODE, keccak256("momentum-01")));
        bytes32 boundNode = adapter.bindLabel("momentum-01");
        assertEq(boundNode, expectedNode);
        assertEq(adapter.labelOf(boundNode), "momentum-01");
        assertTrue(adapter.hasRoles(uint256(boundNode), ROLE_LIVE_SIGNER, signer));

        registry.setRoles(tokenId, signer, 0);
        assertFalse(adapter.hasRoles(uint256(boundNode), ROLE_LIVE_SIGNER, signer));
    }

    function testUnboundNodeReturnsFalse() public {
        address signer = address(0xBEEF);
        uint256 tokenId = uint256(keccak256("momentum-01"));
        registry.setTokenId("momentum-01", tokenId);
        registry.setRoles(tokenId, signer, ROLE_LIVE_SIGNER);

        bytes32 unboundNode = keccak256(abi.encodePacked(PARENT_NODE, keccak256("momentum-01")));
        assertFalse(adapter.hasRoles(uint256(unboundNode), ROLE_LIVE_SIGNER, signer));
    }

    function testEmptyLabelReverts() public {
        vm.expectRevert(ENSv2FleetRoleAdapter.EmptyLabel.selector);
        adapter.bindLabel("");
    }
}
