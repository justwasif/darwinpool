# Security

Not independently audited. This documents design intent and known limits.

## Key custody
- Secrets live in `.env.local` with mode `0600`; it is gitignored and never committed.
- Agent keys are stored in an AES-256-GCM encrypted keystore.

## Spending guardrails (enforced outside the LLM)
- Per-trade cap and per-epoch cap.
- Above the autonomous threshold, an EIP-191 human approval signature is required.
- Uniswap Trading API responses are checked against router, spender and slippage allowlists before signing.

## Smart contract security
- hookData must be the canonical 416-byte encoding, bounding calldata-based DoS.
- Low-S ECDSA enforcement in signature recovery (malleability).
- `nonReentrant` on claim/settlement paths.
- ENS eligibility reads fail closed: a failed read means the quote is rejected and the fee falls back to default.
- Invalid quotes never revert swaps; they emit `QuoteRejected` and use 3000 pips.
- Rebate bounded to 100 bps; fees clamped to [500, 10000] pips.

## Trusted services
Hedera Mirror Node (mirrors ENS/agent state into FleetController via `updateAgentFromMirror`), the x402 facilitator, Pyth, Tavily, Uniswap Trading API and the LLM provider. A compromised mirror relayer could misreport agent state.

## Known limits
No formal audit; testnet deployments only; backtest is a replay; LLM output is untrusted and only acts through guarded paths; owner/admin roles on contracts are trusted.
