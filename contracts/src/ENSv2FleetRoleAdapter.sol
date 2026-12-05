// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IENSv2UserRegistry {
    function findTokenId(string calldata label) external view returns (uint256);
    function hasRoles(uint256 anyId, uint256 roleBitmap, address account) external view returns (bool);
}

/// @notice Trustless namehash -> labelhash EAC adapter for ENSv2 UserRegistry.
/// @dev Preimage binding is permissionless because `node = keccak256(parentNode, keccak256(label))` is deterministic.
contract ENSv2FleetRoleAdapter {
    IENSv2UserRegistry public immutable fleetRegistry;
    bytes32 public immutable parentNode;
    mapping(bytes32 => string) public labelOf;

    event LabelBound(bytes32 indexed node, string label);

    error EmptyLabel();
    error InvalidRegistry();

    constructor(address registry, bytes32 parent) {
        if (registry == address(0) || registry.code.length == 0 || parent == bytes32(0)) revert InvalidRegistry();
        fleetRegistry = IENSv2UserRegistry(registry);
        parentNode = parent;
    }

    function bindLabel(string calldata label) external returns (bytes32 node) {
        if (bytes(label).length == 0) revert EmptyLabel();
        node = keccak256(abi.encodePacked(parentNode, keccak256(bytes(label))));
        if (bytes(labelOf[node]).length == 0) {
            labelOf[node] = label;
            emit LabelBound(node, label);
        }
    }

    function hasRoles(uint256 resource, uint256 roleBitmap, address account) external view returns (bool) {
        string memory label = labelOf[bytes32(resource)];
        if (bytes(label).length == 0) return false;
        uint256 tokenId = fleetRegistry.findTokenId(label);
        if (tokenId == 0) return false;
        return fleetRegistry.hasRoles(tokenId, roleBitmap, account);
    }
}
