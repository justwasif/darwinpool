// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

interface IENSPermissionedRegistry {
    // ENS deployments differ in whether the role bitmap precedes or follows the account.
    function hasRoles(uint256 resource, address account, uint256 roleBitmap) external view returns (bool);
    function hasRoles(uint256 resource, uint256 roleBitmap, address account) external view returns (bool);
}

interface IENSTextResolver {
    function text(bytes32 node, string calldata key) external view returns (string memory);
}

contract FleetController is Ownable {
    enum Status {
        Unknown,
        Alive,
        Pruned
    }

    struct Agent {
        address signer;
        uint64 generation;
        bytes32 parentNode;
        Status status;
        address rebateRecipient;
    }

    mapping(bytes32 => Agent) public agents;
    mapping(address => bool) public operators;
    mapping(address => bool) public relayers;
    mapping(bytes32 => bool) public consumedMirrorProofs;
    IENSPermissionedRegistry public ensRegistry;
    IENSTextResolver public ensResolver;
    uint256 public signerRole;

    error Unauthorized();
    error InvalidAgent();
    error InvalidConfiguration();
    error InvalidMirrorProof();
    event AgentRegistered(
        bytes32 indexed agentNode,
        address indexed signer,
        bytes32 indexed parentNode,
        uint64 generation,
        address rebateRecipient
    );
    event AgentPruned(bytes32 indexed agentNode, address indexed signer, bytes32 ensTxHash);
    event MirroredStatusRecorded(bytes32 indexed agentNode, bytes32 indexed ensTxHash, Status status);
    event ENSConfigured(address registry, address resolver, uint256 signerRole);
    event OperatorSet(address indexed account, bool enabled);
    event RelayerSet(address indexed account, bool enabled);

    constructor(address initialOwner) Ownable(initialOwner) {}

    modifier onlyOperator() {
        if (msg.sender != owner() && !operators[msg.sender]) revert Unauthorized();
        _;
    }

    function setOperator(address account, bool enabled) external onlyOwner {
        operators[account] = enabled;
        emit OperatorSet(account, enabled);
    }

    function setRelayer(address account, bool enabled) external onlyOwner {
        relayers[account] = enabled;
        emit RelayerSet(account, enabled);
    }

    function configureENS(address registry, address resolver, uint256 role) external onlyOwner {
        if ((registry == address(0)) != (resolver == address(0))) revert InvalidConfiguration();
        if (registry != address(0) && (registry.code.length == 0 || resolver.code.length == 0 || role == 0)) {
            revert InvalidConfiguration();
        }
        ensRegistry = IENSPermissionedRegistry(registry);
        ensResolver = IENSTextResolver(resolver);
        signerRole = role;
        emit ENSConfigured(registry, resolver, role);
    }

    function registerAgent(bytes32 node, address signer, address recipient) external onlyOperator {
        _register(node, bytes32(0), signer, recipient);
    }

    function registerChildAgent(bytes32 node, bytes32 parent, address signer, address recipient) external onlyOperator {
        if (agents[parent].status != Status.Alive) revert InvalidAgent();
        _register(node, parent, signer, recipient);
    }

    function _register(bytes32 node, bytes32 parent, address signer, address recipient) internal {
        if (
            node == bytes32(0) || signer == address(0) || recipient == address(0)
                || agents[node].status != Status.Unknown
        ) revert InvalidAgent();
        uint64 generation = parent == bytes32(0) ? 0 : agents[parent].generation + 1;
        agents[node] = Agent(signer, generation, parent, Status.Alive, recipient);
        emit AgentRegistered(node, signer, parent, generation, recipient);
    }

    function pruneAgent(bytes32 node, bytes32 ensTxHash) public onlyOperator {
        Agent storage agent = agents[node];
        if (agent.status != Status.Alive) revert InvalidAgent();
        address signer = agent.signer;
        agent.status = Status.Pruned;
        agent.signer = address(0);
        emit AgentPruned(node, signer, ensTxHash);
    }

    function revokeAgent(bytes32 node, bytes32 ensTxHash) external {
        pruneAgent(node, ensTxHash);
    }

    function updateAgentFromMirror(bytes32 node, address signer, bool alive, address recipient, bytes32 ensTxHash)
        public
    {
        if (msg.sender != owner() && !operators[msg.sender] && !relayers[msg.sender]) revert Unauthorized();
        if (address(ensRegistry) != address(0)) revert InvalidConfiguration();
        if (ensTxHash == bytes32(0) || consumedMirrorProofs[ensTxHash]) revert InvalidMirrorProof();
        Agent storage agent = agents[node];
        if (agent.status == Status.Unknown || (alive && (signer == address(0) || recipient == address(0)))) {
            revert InvalidAgent();
        }
        consumedMirrorProofs[ensTxHash] = true;
        address previousSigner = agent.signer;
        agent.signer = alive ? signer : address(0);
        agent.status = alive ? Status.Alive : Status.Pruned;
        if (alive) agent.rebateRecipient = recipient;
        if (!alive) emit AgentPruned(node, previousSigner, ensTxHash);
        emit MirroredStatusRecorded(node, ensTxHash, agent.status);
    }

    function recordMirroredStatus(bytes32 node, address signer, bool alive, address recipient, bytes32 ensTxHash)
        external
    {
        updateAgentFromMirror(node, signer, alive, recipient, ensTxHash);
    }

    function rebateRecipient(bytes32 node) external view returns (address) {
        return agents[node].rebateRecipient;
    }

    function isAgentQuoteEligible(bytes32 node, address signer) external view returns (bool) {
        Agent memory agent = agents[node];
        if (signer == address(0) || agent.status != Status.Alive || agent.signer != signer) return false;
        if (address(ensRegistry) == address(0)) return true;
        try ensRegistry.hasRoles(uint256(node), signer, signerRole) returns (bool allowed) {
            if (!allowed) return false;
        } catch {
            try ensRegistry.hasRoles(uint256(node), signerRole, signer) returns (bool allowed) {
                if (!allowed) return false;
            } catch {
                return false;
            }
        }
        try ensResolver.text(node, "darwinpool.status") returns (string memory status) {
            return keccak256(bytes(status)) == keccak256("alive");
        } catch {
            return false;
        }
    }
}
