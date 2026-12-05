# Architecture decision records

Keep sponsor, chain and architecture decisions here, with official evidence.
Status vocabulary: **proposed**, **accepted**, **superseded**, **rejected**.
Never treat a planned integration as a confirmed deployment. ADRs are append-only
in intent: supersede an accepted decision with a new linked record rather than
silently changing its rationale.

## Decision index

| ID | Date | Area | Decision | Status |
|---|---|---|---|---|
| ADR-001 | 2026-12-05 | Toolchain | Phase 1 reproducible scaffold | Accepted |
| ADR-002 | 2026-12-05 | Chain / ENS / Uniswap | Sepolia co-location; refresh ENS deployment artifacts | Accepted |
| ADR-003 | 2026-12-05 | Hedera / payments | Blocky402 x402 settlement with third-party paid sellers | Accepted |
| ADR-004 | 2026-12-05 | Hedera / DeFi | Pyth Hermes oracle and SaucerSwap V2 conditional order manager | Accepted |
| ADR-005 | 2026-12-05 | CCA / shares | Pin CCA v1.1.0 and seed immutable full-range liquidity | Accepted |

## ADR-005: Phase 3B CCA and shareholder accounting

- **Pin:** Official Uniswap CCA v1.1.0, `a0aabaa45d8677a4944fc04d5dea2c4b499b3d3a`.
  Source: https://github.com/Uniswap/continuous-clearing-auction/tree/a0aabaa45d8677a4944fc04d5dea2c4b499b3d3a
  This release implements `IDistributionStrategy.initializeDistribution`, unlike current upstream's renamed `create` API. No upstream Solidity changes are made.
- **Compiler:** CCA and v4-core both require exactly 0.8.26. Retain pinned solc 0.8.26 / Cancun / via-IR. CCA's Solady and blocknumberish are recursively pinned; its unscoped v4-periphery import resolves to its own pin. DarwinPool keeps its Phase 3A scoped v4-periphery pin for BaseHook and HookMiner.
- **Lifecycle:** Validate recipients are the launcher, create the auction, push auction shares, call `onTokensReceived`. Finalization checkpoints the end, requires graduation, measures actual swept currency, and separately sweeps unsold shares. ERC-20 bids use canonical Permit2: bidders approve the token to Permit2 and Permit2 allowance to the auction. Integration tests use upstream's real precompiled Permit2 deployment helper, not a mock.
- **Economics:** Fixed supply is auctionSupply + lpSeedSupply. Capital split is configurable below 10000 bps; both LP budgets must produce nonzero liquidity. Only reserved lpSeedSupply is seeded; unsold tokens and unused seed dust go to capitalRecipient. Full-range v4 positions are held permanently by the launcher; there is deliberately no operator withdrawal path in this phase. Donations and concurrent auctions are excluded from per-auction budget accounting.
- **Price:** CCA expresses raw currency units per raw share unit in Q96. Invert for currency-token ordering, then derive sqrtPriceX96 with integer arithmetic; do not apply human-decimal scaling a second time. Tick spacing is operator-selected and validated against v4 limits.
- **Rewards:** Distribution snapshots are at `syncRebates`, not at swap time. Transfers preserve all already-synced entitlements and fractional per-account carry; transfers before sync change who participates in that upcoming snapshot. Unclaimed CCA tokens and LP-held tokens participate as ordinary holders; rewards attributed to those contract addresses are not forwarded automatically. Index rounding dust stays in the token. Fixed supply is capped at 1e36; rebasing/fee-on-transfer currencies are unsupported. Transfers settle every previously funded reward currency, so cost grows with distinct rebate currencies; operators must constrain pool currencies operationally.
- **Trust:** EvolutionEngine owner/operators choose launch configuration. The launcher must separately be authorized on FleetController. Finalization is atomic and repeat calls revert; failed/non-graduating auctions remain refundable through CCA, but reserved launch shares have no recovery workflow in this phase. This is not a security audit.
- **Deployment boundary:** Scripts compile and are intended for explicit broadcast using unlocked/keystore signers, with public configuration supplied in process environment. They do not load any environment file. No live deployment, funding, ENS mutation or transaction broadcast is claimed.


## ADR-001: Phase 1 reproducible scaffold

- **Date:** 2026-12-05
- **Status:** Accepted
- **Context:** Establish the SPEC §2 repository layout without implementing
  subsequent phases or fabricating product behaviour.
- **Decision:** Use pnpm 10.28.2 through Corepack, Node 22 or newer, TypeScript
  5.9.3 with strict NodeNext ESM and ES2023 output (supported by Node 22), and
  Vitest 4.0.18. All twelve workspaces start as empty ES modules. Keep even the
  future public client private until its publishing phase. The web workspace is
  a TypeScript scaffold, not a premature Next.js app.
- **Contracts:** Solidity 0.8.26, Cancun EVM, optimizer enabled with 200 runs,
  via-IR, forge-std v1.9.7 pinned to submodule commit
  `77041d2ce690e692d6e03cc812b57d1ddaa4d505`. CI uses Foundry v1.7.1.
- **Resources:** Node heap 1536 MiB; workspace concurrency 2; Foundry jobs 4;
  Vitest at most one worker per invocation. No services or watchers are started.
- **Configuration:** `.env.example` has empty assignments, including ports;
  requested port defaults are comments to respect the no-values requirement.
  The database/container naming prefix is `darwinpool-`.
- **Consequences:** Product dependencies and business exports arrive only in
  their assigned phases. Packages without tests explicitly permit no tests;
  the shared package must run its actual scaffold tests without that escape.
- **Evidence:** SPEC §2 and the Phase 1 task; toolchain manifests and submodule
  gitlink are the reproducibility records, not sponsor deployment evidence.

## ADR-002: ENSv2 / hook / CCA chain selection

- **Date / status:** 2026-12-05 — Accepted for ENSv2 / Uniswap v4 co-location.
- **Decision:** Use Ethereum Sepolia (11155111) for the fleet and fee hook.
  Uniswap's official deployment table and ENS's official Sepolia artifacts
  establish co-location. CCA verification remains out of Phase 3A scope.
- **Sources:** https://docs.uniswap.org/contracts/v4/deployments and
  https://docs.ens.domains/ensv2/deployments (currently Page Not Found).
  Fallback: https://github.com/ensdomains/contracts-v2/tree/main/contracts/deployments/sepolia;
  exact per-contract artifact URLs and current addresses are in ADDRESSES.md.
- **Address correction:** Supplied ETHRegistry `0xf60aba43e1f7f3dab1186ff03b561401c9df85e2`,
  ETHRegistrar `0xd6d8369e55c94ae8afa714e6cf7ab5be54d5cc81`, and BatchRegistrar
  `0x4a4c8b7cdab6b19dc2cdb417cdb53a2ccbaf5322` are not the current official
  artifact addresses. Preserve these as unverified historical candidates only.
- **ENS integration:** Configure the actual fleet PermissionedRegistry and text
  resolver, not the UniversalResolver proxy. `agentNode` is the EAC resource ID
  (registry-scoped label/token identifier), and the resolver must accept the
  same bytes32 identifier; use a dedicated adapter if its node convention differs.
  The current official ABI orders `hasRoles(resource, roleBitmap, account)`;
  the requested legacy `hasRoles(resource, account, roleBitmap)` adapter is also
  supported. A false role result is final; only a reverting unsupported legacy
  selector triggers the official ABI fallback. Configure a nonzero signer bitmap.
- **Trust:** Owner/operator control registrations and pruning. Bootstrap mode
  uses local registrations. Mirror mode additionally trusts authorized relayers;
  transaction hashes are nonzero, single-use audit references, NOT inclusion,
  finality, ordering or cross-chain proofs. Relayers must submit finalized updates
  in order; owner/operator must seed unknown names via registration. Mirror
  updates cannot override live ENS mode. ENS read errors fail closed.
- **Hook economics:** Default deployment test rebate is 10 bps, capped at 100
  bps of positive unspecified output. Exact-output swaps have unspecified input
  and earn no rebate; never debit an unexpected input currency. Rebates reduce
  trader output rather than subsidizing it. Claims use checks-effects-interactions
  and a reentrancy guard. Attribution uses a storage slot reset before every
  swap and before `take`; no external state-changing call occurs between quote
  selection and afterSwap attribution. Quotes are reusable until expiry and
  domain-bound to chain ID and hook address.
- **Dependencies:** v4-periphery `3779387e5d296f39df543d23524b050f89a62917`
  retains official BaseHook / HookMiner (removed in later upstream revisions).
  v4-core `59d3ecf53afa9264a16bba0e38f4c5d2231f80bc` matches its nested core pin;
  OpenZeppelin v5.4.0 `c64a1edb67b6e3f4a15cca8909c9482ad33a02b0`.
  Solidity 0.8.26 / Cancun / via-IR remains compatible with core's exact pragma.
- **Verification boundary:** Documentation/artifacts checked; local real-manager
  tests and optional fork checks are recorded in PROGRESS.md. No live DarwinPool
  deployment or live ENS permission/record mutation is claimed.

## ADR-003: Hedera x402 settlement and paid providers

- **Date / status:** 2026-12-05 — Accepted.
- **Area / SPEC sections:** SPEC §3.2 (paid inference and data inputs), §4.2
  (HCS `PNL_LEDGER` cost lines), §7 (epoch scoring must subtract inference and
  data costs).
- **Context:** SPEC requires every agent to buy at least one inference and one
  data input over x402 from third-party providers, paid from the agent's own
  Hedera account. Builder-run sellers are not acceptable inputs, and builder-funded
  traffic is labelled `test` and excluded from reported P&L.
- **Decision:** Settle x402 payments on **Hedera testnet via Blocky402**
  (`https://api.testnet.blocky402.com` as the facilitator endpoint), USDC as the
  settlement asset. The runtime pays through an injectable payer adapter
  (`X402PayerAdapter`) that signs from the agent's own Hedera account; the
  adapter is the only place that holds settlement credentials, so the buyer,
  pricer and hedger stay testable. The buyer parses the HTTP 402 challenge
  (`accepts` / `paymentRequirements`), enforces a per-call budget cap from
  `genome.spendingPolicy.maxInferenceCostPerQuoteUsdc` **before** paying, retries
  with the `PAYMENT-SIGNATURE` header, and writes the settled amount, counterparty
  `payTo` and transaction id to the HCS `PNL_LEDGER` as a `cost` entry with
  category `inference` or `data`. Sellers whose `payTo` is on the builder address
  list are refused outright.
- **Third-party sellers:** Inference is bought from a third-party x402 inference
  seller (`X402_INFERENCE_URL`, for example an Inference Shell deployment on
  x402) and data from a third-party x402 data seller (`X402_DATA_URL`, for
  example a CoinGecko-style x402 endpoint). When no x402 inference URL is
  configured the buyer falls back to the **Gemini REST API**
  (`GEMINI_API_KEY`) and books the cost from published per-1M-token rates under
  category `inference`, so the cost line is never missing from the ledger.
- **Alternatives considered:** (a) paying a builder-run endpoint — rejected, it
  violates the "no builder-run seller" constraint and inflates the fleet's
  apparent margin; (b) running our own inference — rejected, it inverts the
  product (the agent must consume independent signal); (c) x402 on Ethereum
  mainnet — rejected for Phase 5 because the fleet treasury, topics and accounts
  live on Hedera and cross-chain settlement adds no value at this scale.
- **Consequences / trust:** The payer adapter is trusted with the agent's funds,
  so the budget cap is enforced in the buyer as well as the adapter and any
  amount above the cap raises instead of paying. Facilitator and seller are
  third parties: the amount written to `PNL_LEDGER` is the amount the payer
  reports as settled, and it is the audit record the evolution engine scores.
  Gemini fallback cost is an estimate from published token rates, not a settled
  transfer, so its `txId` is the provider response id and its `chain` is
  `offchain-gemini`; that keeps it distinguishable from real on-chain spend.
- **Verification performed:** `agents/runtime/test/x402Buyer.test.ts` drives the
  402 → pay → retry → ledger path with an injected fetcher and payer, and asserts
  the budget refusal, the builder-seller refusal and the Gemini fallback cost
  line. No live facilitator call has been made from this phase, so no settled
  third-party payment is claimed here.

## ADR-004: Hedera oracle and order execution

- **Date / status:** 2026-12-05 — Accepted.
- **Area / SPEC sections:** SPEC §3.2 (oracle inputs), §4.4 (hedging, order
  management, guardrails), §6 (fee hook consumes the signed quote).
- **Context:** Quotes need a live reference price and a volatility signal, and
  each agent must hedge inventory on **SaucerSwap V2** with limit-style orders
  that can be placed, moved and cancelled, executing only when the guardrails
  allow. SaucerSwap exposes AMM swaps, not a native resting limit order book.
- **Decision:** Take oracle prices from **Pyth Hermes**
  (`https://hermes.pyth.network/v2/updates/price/latest`) through the runtime's
  `PythOracleFeed`, which rejects stale publishes (>60 s) and wide confidence
  intervals (>1 % of price) so a stale oracle cannot produce a quote. Run the
  order book in the runtime: `SaucerSwapV2Hedger` keeps conditional orders
  (trigger price, trigger toxicity, size) and executes a triggered order as a
  single `exactInputSingle` swap on the **SaucerSwap V2 SwapRouter** —
  `0.0.1414040` on testnet, `0.0.3949434` on mainnet, addresses in
  `docs/ADDRESSES.md`. Every place, move, cancel, trigger and execution is
  written to the HCS `DECISIONS` topic; the realised hedge P&L and the gas cost
  are written to `PNL_LEDGER` with categories `hedgePnL` and `gas`.
- **Guardrail coupling:** A triggered swap is submitted to `GuardrailEngine`
  first and only reaches the router when the evaluation returns `allowed` (or
  `approved` after a human signature). A blocked order is recorded as blocked
  and never reaches the router; an order above `humanApprovalThresholdUsdc`
  stays in `pending_approval` until a valid EIP-191 signature from
  `HUMAN_APPROVAL_SIGNER_ADDRESS` is presented, so the runtime — not the
  dashboard — is the enforcement point.
- **Alternatives considered:** (a) SaucerSwap native limit orders — rejected,
  they do not exist on V2; (b) a Uniswap v4 position manager for hedging —
  rejected, it expresses LP ranges rather than a conditional sell of inventory;
  (c) Chainlink or Supra on Hedera — rejected for now because Pyth Hermes needs
  no on-chain price-feed registry and is already reachable from the runtime,
  while the alternative feeds must be verified as live on Hedera first.
- **Consequences / trust:** The runtime is the order book, so an operator with
  keystore access can place and cancel orders; the HCS decision log plus the
  on-chain swap transaction ids are the audit trail. Swap execution carries
  slippage risk between the trigger price and the fill, which is why the order
  stores `amountOutMinimum` and why realised P&L, not the trigger price, is
  what the epoch books score.
- **Verification performed:** `agents/runtime/test/hedger.test.ts` covers place,
  move, cancel, trigger execution (router call, `hedgePnL` and `gas` ledger
  lines) and the blocked case; `agents/runtime/test/guardrails.test.ts` covers
  the per-trade cap, the per-epoch cap and the human-approval queue with a real
  EIP-191 signature check. Router calls are executed through an injected
  executor in tests, so no live swap is claimed here.

## New ADR template

### ADR-NNN: Title

- **Date:**
- **Status:** Proposed
- **Area / SPEC sections:**
- **Context / problem:**
- **Options considered:**
- **Decision and rationale:**
- **Official source URLs / deployment evidence:**
- **Consequences / security and trust assumptions:**
- **Verification performed / outstanding:**
- **Supersedes / superseded by:**

## Agents never buy data from the fleet's own endpoint (Dec 6)

- **Problem found:** the live gateway pointed every agent's `X402_DATA_URL` at the
  fleet's own `/v1/market-data` endpoint, paid into the fleet treasury
  `0.0.11739008`, and that endpoint returned fixed numbers
  (`volatilityBoost: 0.004`, `liquidationRiskScore: 0.18`). The agents were also
  started with an empty builder list, which switched off the refusal described
  above. That broke two rules: a builder-run seller is not a real cost, and no
  hard-coded values.
- **Fix:** `createLiveGateway` now passes the treasury, the operator, the three
  agent accounts and `BUILDER_CONTROLLED_ADDRESSES` as the agents' refused
  sellers, and the agents buy data only from `X402_DATA_URL` (a third-party
  seller). With it unset, they buy no paid data and price from free public
  inputs only (oracle prices, Sepolia pool state and news).
- **The endpoint itself** stays up as a product the fleet sells to outside
  agents. It now computes its answer from live public ETH/USD hourly prices
  (DefiLlama): `volatilityBoost` is how far the last 6 hours' realised volatility
  is above the 24-hour level, and `liquidationRiskScore` combines the drawdown
  from the 24-hour high with realised volatility. The inputs are returned with
  the answer.
- **Ledger history:** the earlier `data` cost entries paid to `0.0.11739008` are
  labelled `test` and are excluded from P&L. No third-party x402 data seller on
  Hedera testnet has been found yet, so agent-paid data from a third party is
  still not done.
