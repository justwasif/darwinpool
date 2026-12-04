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
| ADR-003 | | Hedera / payments | Verify Blocky402 and paid third-party providers | Proposed |
| ADR-004 | | Hedera / DeFi | Verify SaucerSwap order support and oracle feed | Proposed |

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

- **Status:** Proposed — research belongs to Phase 5.
- **Question:** Which official Blocky402 network, asset and facilitator apply?
  Which independent x402 inference and data sellers will agents actually pay?
- **Required evidence:** Official facilitator documentation and real provider
  URLs, pricing, settlement networks and payment verification results.
- **Constraint:** Builder-run sellers are not acceptable paid input providers;
  builder-funded traffic is labelled `test` and excluded from reported P&L.
- **Decision / alternatives / consequences / verification:** Not yet recorded.

## ADR-004: Hedera oracle and order execution

- **Status:** Proposed — research belongs to Phase 5.
- **Question:** Which oracle feeds are live, and does SaucerSwap support native
  limit orders or require conditional swaps managed by the runtime?
- **Required evidence:** Official deployment/feed documentation and supported
  methods, plus applicable guardrail and approval tests.
- **Decision / alternatives / consequences / verification:** Not yet recorded.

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
