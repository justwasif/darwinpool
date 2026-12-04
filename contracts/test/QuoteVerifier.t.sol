// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Test} from "forge-std/Test.sol";
import {QuoteVerifier as Q} from "../src/QuoteVerifier.sol";

contract QuoteVerifierTest is Test {
    function quote() internal pure returns (Q.RiskQuote memory) {
        return Q.RiskQuote(bytes32(uint256(1)), bytes32(uint256(2)), 100, 20, 30, 4500, 1000, bytes32(uint256(3)));
    }

    function testHashMatchesIndependentEncoding() public pure {
        Q.RiskQuote memory q = quote();
        bytes32 typehash = keccak256(
            "RiskQuote(bytes32 agentNode,bytes32 poolId,uint256 toxicityBps,uint256 expectedSlippageBps,uint256 volatility1hBps,uint24 recommendedFeePips,uint64 validUntil,bytes32 reasoningHash)"
        );
        assertEq(
            Q.hashQuote(q),
            keccak256(
                abi.encode(
                    typehash,
                    q.agentNode,
                    q.poolId,
                    q.toxicityBps,
                    q.expectedSlippageBps,
                    q.volatility1hBps,
                    q.recommendedFeePips,
                    q.validUntil,
                    q.reasoningHash
                )
            )
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("DarwinPool"),
                keccak256("1"),
                uint256(1),
                address(123)
            )
        );
        assertEq(Q.domainSeparator(1, address(123)), domain);
        assertEq(Q.hashTypedData(q, 1, address(123)), keccak256(abi.encodePacked(hex"1901", domain, Q.hashQuote(q))));
    }

    function testFuzzRecover(uint256 key, uint24 fee) public {
        key = bound(key, 1, 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364140);
        Q.RiskQuote memory q = quote();
        q.recommendedFeePips = fee;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, Q.hashTypedData(q, 1, address(this)));
        bytes memory sig = abi.encodePacked(r, s, v);
        assertEq(Q.recoverSigner(q, sig, 1, address(this)), vm.addr(key));
        assertNotEq(Q.recoverSigner(q, sig, 2, address(this)), vm.addr(key));
        assertNotEq(Q.recoverSigner(q, sig, 1, address(123)), vm.addr(key));
        q.toxicityBps++;
        assertNotEq(Q.recoverSigner(q, sig, 1, address(this)), vm.addr(key));
    }

    function testInvalidAndMalleableSignatures() public {
        Q.RiskQuote memory q = quote();
        assertEq(Q.recoverSigner(q, hex"1234", 1, address(this)), address(0));
        assertEq(Q.recoverSigner(q, new bytes(65), 1, address(this)), address(0));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(123, Q.hashTypedData(q, 1, address(this)));
        uint256 highS = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s);
        assertEq(
            Q.recoverSigner(q, abi.encodePacked(r, bytes32(highS), uint8(v == 27 ? 28 : 27)), 1, address(this)),
            address(0)
        );
    }

    function testFuzzClamp(uint24 fee) public pure {
        uint24 clamped = Q.clampFee(fee);
        assertGe(clamped, 500);
        assertLe(clamped, 10_000);
        assertEq(clamped, fee < 500 ? 500 : fee > 10_000 ? 10_000 : fee);
    }

    function testClampEdges() public pure {
        assertEq(Q.clampFee(0), 500);
        assertEq(Q.clampFee(499), 500);
        assertEq(Q.clampFee(500), 500);
        assertEq(Q.clampFee(3000), 3000);
        assertEq(Q.clampFee(10_000), 10_000);
        assertEq(Q.clampFee(10_001), 10_000);
    }
}
