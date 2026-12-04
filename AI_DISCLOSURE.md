# AI disclosure

DarwinPool is built with AI assistance for ETHGlobal Agentic Markets 2026.
The idea, specification and prompts were written with AI. Code is built by
**Mel AI**, under the project's **Antigravity AI** orchestration and verification
workflow. This is a living disclosure, not a claim that future integrations or
deployments have been completed or independently audited.

For Phase 1, Mel implemented the scaffold and ran the local checks, and Antigravity independently reviewed the diff and verified workspace builds, typecheck, Vitest, and Foundry tests. Human maintainers remain responsible for submission, operational approvals and all funds.

## Live component table

Update this table whenever a component changes; record verification in PROGRESS.md.

| Component / files | AI assistance | Current state / verification |
|---|---|---|
| IDEA.md, SPEC.md, PROMPT.md | AI-assisted planning, provided by project | Source planning documents retained unchanged |
| PROGRESS.md | AI-assisted progress tracking | Phase 1 checks recorded after execution |
| Root workspace, TypeScript and Vitest configuration, pnpm-lock.yaml | Mel AI implementation | Phase 1 scaffold; see PROGRESS.md for local results |
| packages/*, agents/*, services/*, apps/web, backtest | Mel AI implementation | Empty valid module entrypoints only; no product logic yet |
| packages/shared/test | Mel AI test authoring | Tests module import and package entrypoint metadata |
| contracts/foundry.toml, contracts/test/Sanity.t.sol | Mel AI implementation | Foundry and forge-std sanity checks, not product contracts |
| contracts/lib/forge-std | Third-party Foundry contributors | Unmodified dependency pinned by submodule commit |
| .gitignore, .env.example, .github/workflows/ci.yml | Mel AI implementation | Ignore rules, full-phase configuration inventory and CI scaffold |
| AI_DISCLOSURE.md, docs/ADDRESSES.md, docs/DECISIONS.md | Mel AI drafting | Living disclosure, unfilled address inventory and ADR log |
| scripts/generate-wallets.ts, scripts/lib/wallets.ts, scripts/test/generate-wallets.test.ts | Mel AI implementation; Antigravity review & execution | Phase 2 wallet generator + 30 Vitest tests verified |
| contracts/src/{QuoteVerifier,FleetController,DarwinFeeHook}.sol, contracts/test/* | Mel AI implementation and tests | Phase 3A local real-PoolManager integration, fuzz and optional fork tests; see PROGRESS.md |
| .gitmodules, contracts/foundry.lock, contracts/foundry.toml, contracts/lib/{v4-core,v4-periphery,openzeppelin-contracts} | Mel AI dependency selection; upstream third-party code unmodified | Pinned recursive submodules; official BaseHook and HookMiner |
| docs/ADDRESSES.md, docs/DECISIONS.md | Mel AI research and drafting | Phase 3A official deployment evidence and accepted ADR-002; stale supplied ENS addresses corrected |
| contracts/src/{StrategyShareToken,SpeciationLauncher}.sol, contracts/test/{StrategyShareToken,SpeciationLauncher}.t.sol, contracts/script/*.s.sol | Mel AI implementation and tests | Phase 3B official CCA, real PoolManager and signed-quote shareholder rebate loop; see PROGRESS.md |
| contracts/lib/continuous-clearing-auction | Unmodified official Uniswap code; Mel selected pin | v1.1.0 at a0aabaa45d8677a4944fc04d5dea2c4b499b3d3a, recursive dependencies |
| packages/shared/src/*, packages/shared/test/* | Mel AI implementation and tests | Phase 4A strict schemas, Solidity-compatible quote encoding, canonical genome hashing and exclusion-based epoch accounting |
| packages/hedera/src/*, packages/hedera/test/*, package manifests and TypeScript configurations, pnpm-lock.yaml | Mel AI implementation and dependency integration | Phase 4A real SDK/RPC integrations; automated transport-mocked tests, no funded transactions |
| docs/ADDRESSES.md | Mel AI provenance checks | Phase 4A official GitHub deployment tables and live Hedera Mirror Node contract records |
| Remaining Phases 4B–9 | Pending | No deployed DarwinPool contracts, live agents or revenue claims |

## Verification boundaries

Local command results are not proof of a successful GitHub Actions run. No
security audit, sponsor deployment confirmation, economic performance or
mainnet operation is implied by this scaffold. No secrets are included in the
configuration template or this disclosure.
