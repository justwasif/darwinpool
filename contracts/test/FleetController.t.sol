// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Test} from "forge-std/Test.sol";
import {FleetController} from "../src/FleetController.sol";

contract ENSMock {
    mapping(uint256 => mapping(address => uint256)) public roles;
    mapping(bytes32 => string) public statuses;
    bool public broken;

    function setRole(bytes32 node, address signer, uint256 role) external {
        roles[uint256(node)][signer] = role;
    }

    function setStatus(bytes32 node, string calldata status) external {
        statuses[node] = status;
    }

    function setBroken(bool value) external {
        broken = value;
    }

    function hasRoles(uint256 resource, address account, uint256 bitmap) external view returns (bool) {
        require(!broken);
        return roles[resource][account] & bitmap == bitmap;
    }

    function text(bytes32 node, string calldata key) external view returns (string memory) {
        require(!broken && keccak256(bytes(key)) == keccak256("darwinpool.status"));
        return statuses[node];
    }
}

contract OfficialENSMock {
    bool public allowed = true;

    function setAllowed(bool value) external {
        allowed = value;
    }

    function hasRoles(uint256, uint256 bitmap, address) external view returns (bool) {
        return allowed && bitmap == 8;
    }

    function text(bytes32, string calldata) external pure returns (string memory) {
        return "alive";
    }
}

contract FleetControllerTest is Test {
    FleetController fleet;
    ENSMock ens;
    bytes32 constant NODE = keccak256("agent");
    address constant SIGNER = address(123);

    function setUp() public {
        fleet = new FleetController(address(this));
        ens = new ENSMock();
        fleet.registerAgent(NODE, SIGNER, SIGNER);
    }

    function testRegistrationAndChild() public {
        bytes32 child = keccak256("child");
        fleet.registerChildAgent(child, NODE, address(456), address(789));
        (address signer, uint64 generation, bytes32 parent, FleetController.Status status, address recipient) =
            fleet.agents(child);
        assertEq(signer, address(456));
        assertEq(generation, 1);
        assertEq(parent, NODE);
        assertEq(uint8(status), uint8(FleetController.Status.Alive));
        assertEq(recipient, address(789));
        vm.expectRevert(FleetController.InvalidAgent.selector);
        fleet.registerAgent(NODE, SIGNER, SIGNER);
    }

    function testLiveENSRoleAndStatus() public {
        fleet.configureENS(address(ens), address(ens), 8);
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
        ens.setRole(NODE, SIGNER, 8);
        ens.setStatus(NODE, "alive");
        assertTrue(fleet.isAgentQuoteEligible(NODE, SIGNER));
        ens.setRole(NODE, SIGNER, 0);
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
        ens.setRole(NODE, SIGNER, 8);
        ens.setStatus(NODE, "pruned");
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
        ens.setStatus(NODE, "alive");
        ens.setBroken(true);
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
    }

    function testOfficialENSABI() public {
        OfficialENSMock officialENS = new OfficialENSMock();
        fleet.configureENS(address(officialENS), address(officialENS), 8);
        assertTrue(fleet.isAgentQuoteEligible(NODE, SIGNER));
        officialENS.setAllowed(false);
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
    }

    function testPruningClearsSigner() public {
        fleet.pruneAgent(NODE, keccak256("prune"));
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
        (address signer,,,,) = fleet.agents(NODE);
        assertEq(signer, address(0));
    }

    function testMirrorProofAndRelayer() public {
        address relayer = address(77);
        fleet.setRelayer(relayer, true);
        bytes32 proof = keccak256("ens transaction");
        vm.prank(relayer);
        fleet.recordMirroredStatus(NODE, SIGNER, false, SIGNER, proof);
        assertTrue(fleet.consumedMirrorProofs(proof));
        assertFalse(fleet.isAgentQuoteEligible(NODE, SIGNER));
        vm.expectRevert(FleetController.InvalidMirrorProof.selector);
        fleet.recordMirroredStatus(NODE, SIGNER, true, SIGNER, proof);
        fleet.updateAgentFromMirror(NODE, address(9), true, address(10), keccak256("new transaction"));
        assertTrue(fleet.isAgentQuoteEligible(NODE, address(9)));
        fleet.configureENS(address(ens), address(ens), 8);
        vm.expectRevert(FleetController.InvalidConfiguration.selector);
        fleet.updateAgentFromMirror(NODE, SIGNER, true, SIGNER, keccak256("third"));
    }

    function testAuthorizationAndConfiguration() public {
        vm.prank(address(99));
        vm.expectRevert(FleetController.Unauthorized.selector);
        fleet.pruneAgent(NODE, bytes32(0));
        vm.prank(address(99));
        vm.expectRevert(FleetController.Unauthorized.selector);
        fleet.updateAgentFromMirror(NODE, SIGNER, false, SIGNER, keccak256("proof"));
        fleet.setOperator(address(99), true);
        vm.prank(address(99));
        fleet.revokeAgent(NODE, bytes32(0));
        vm.expectRevert(FleetController.InvalidConfiguration.selector);
        fleet.configureENS(address(ens), address(0), 8);
    }
}
