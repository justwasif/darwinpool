// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

library QuoteVerifier {
    uint24 internal constant MIN_FEE_PIPS = 500;
    uint24 internal constant MAX_FEE_PIPS = 10_000;
    uint24 internal constant DEFAULT_FEE_PIPS = 3000;
    bytes32 internal constant TYPEHASH = keccak256(
        "RiskQuote(bytes32 agentNode,bytes32 poolId,uint256 toxicityBps,uint256 expectedSlippageBps,uint256 volatility1hBps,uint24 recommendedFeePips,uint64 validUntil,bytes32 reasoningHash)"
    );
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    struct RiskQuote {
        bytes32 agentNode;
        bytes32 poolId;
        uint256 toxicityBps;
        uint256 expectedSlippageBps;
        uint256 volatility1hBps;
        uint24 recommendedFeePips;
        uint64 validUntil;
        bytes32 reasoningHash;
    }

    function hashQuote(RiskQuote memory quote) internal pure returns (bytes32) {
        return keccak256(abi.encode(TYPEHASH, quote));
    }

    function domainSeparator(uint256 chainId, address verifyingContract) internal pure returns (bytes32) {
        return
            keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("DarwinPool"), keccak256("1"), chainId, verifyingContract));
    }

    function hashTypedData(RiskQuote memory quote, uint256 chainId, address verifyingContract)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(chainId, verifyingContract), hashQuote(quote)));
    }

    function recoverSigner(RiskQuote memory quote, bytes memory signature, uint256 chainId, address verifyingContract)
        internal
        pure
        returns (address)
    {
        (address signer, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(hashTypedData(quote, chainId, verifyingContract), signature);
        return err == ECDSA.RecoverError.NoError && signer != address(0) ? signer : address(0);
    }

    function clampFee(uint24 fee) internal pure returns (uint24) {
        return fee < MIN_FEE_PIPS ? MIN_FEE_PIPS : fee > MAX_FEE_PIPS ? MAX_FEE_PIPS : fee;
    }
}
