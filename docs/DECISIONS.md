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
| ADR-002 | | Chain / ENS / Uniswap | Confirm ENSv2 and Uniswap v4 co-location | Proposed |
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

- **Status:** Proposed — research belongs to Phase 3.
- **Question:** Are official ENSv2 and Uniswap v4 deployed together on Sepolia?
  Is CCA available there?
- **Required evidence:** Official deployment documentation, exact chain IDs and
  addresses with source URLs in ADDRESSES.md.
- **Decision criteria:** Prefer co-location; otherwise follow SPEC §1 and §5.4,
  explicitly recording a self-deployment or ENS mirror relayer requirement.
- **Decision / alternatives / consequences / verification:** Not yet recorded.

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
