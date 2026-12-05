# DarwinPool Build Progress

> Shared orchestrator/worker checklist covering every section of `SPEC.md` and its Definition of Done.
> Orchestrator: Antigravity | Worker: Mel (`mel agent --model auto --mode genius`)

## Resource & Credit Budget

- **Mel credit budget (DarwinPool only):** `2,000` credits max
- **Credits spent so far:** `~1,844.74 / 2,000` (exact across all JSONL logs: `1,774.74` + Phase 2 `<= 70`; remaining: `~155.26`)
- **Active DarwinPool background PIDs:** none
- **Assigned DarwinPool ports:**
  - Web app: `3410`
  - x402 gateway: `3411`
  - Indexer: `3412`
  - MCP server: `3413`
  - Anvil: `8645`
- **Container / DB prefix:** `darwinpool-`

### Credit Ledger by Phase

| Phase | Description | Credits Spent | Cumulative | Notes |
|---|---|---:|---:|---|
| 1 | Monorepo scaffold, `.gitignore`, `.env.example`, CI | 79.3 | 79.3 | Done & verified |
| 2 | Wallet & account generation script + `MORNING_TODO.md` | <=70 | ~149.3 | Done & verified (30 tests green) |
| 3 | Contracts (`DarwinFeeHook`, `QuoteVerifier`, `FleetController`, `StrategyShareToken`, `SpeciationLauncher`) + tests | 287 | ~436.3 | Done & verified (3A: 151, 3B: 136; 40/40 Foundry + Sepolia fork green) |
| 4 | Shared packages (`shared`, `hedera`, `ens`, `uniswap`) | ~323.2 | ~759.5 | Done & verified (255/255 Vitest green; caught & fixed ERC-7930 bug) |
| 5 | Agent runtime + 3 genomes + x402 gateway + HCS + SaucerSwap hedging | ~393.5 | ~1,153 | Done & verified (306/306 Vitest green) |
| 6 | EvolutionEngine (prune + speciate + CCA launch) | ~250.5 | ~1,403.5 | Done & verified (315/315 Vitest green) |
| 7 | Indexer + Next.js web app (all §8 pages) + Playwright | 326.0 | ~1,689.8 | Done & verified (7A: 90, 7B: 145+91; `next build` + 6/6 Playwright E2E green) |
| 8 | `packages/client` (npm + MCP), `backtest/`, SPEC §9 docs | 155.0 | ~1,844.7 | Done & verified (8A: 101.08, 8B: 53.88; 384 total tests green) |
| 9 | Testnet/mainnet deployment + real epoch execution | 0 | ~1,844.7 | Starting |

---

## Phase Checklist

### Phase 1: Monorepo Scaffold & CI
- [x] `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json`, workspace directory layout matching SPEC §2
- [x] `.gitignore` verified (`.env`, `.env.local`, `*.key`, `keys/`, build artifacts ignored)
- [x] `.env.example` documenting all required environment variables (no secret values)
- [x] `contracts/` Foundry workspace initialized (`foundry.toml` with pinned compiler/settings)
- [x] `.github/workflows/ci.yml` running Foundry (`forge test`) and workspace `vitest` / typecheck
- [x] Initial `AI_DISCLOSURE.md`, `docs/ADDRESSES.md`, `docs/DECISIONS.md` scaffolds committed
- [x] Verified: CI commands pass locally (`forge test --jobs 4`, `pnpm -r --workspace-concurrency=2 build/typecheck/test`)

### Phase 2: Wallet & Account Generation Script
- [x] Script generating required wallets/keys (`scripts/generate-wallets.ts` + `scripts/lib/wallets.ts`) writing secrets **only** to `.env.local` (preserving all existing populated keys, `0600` perms, symlink/hardlink/TOCTOU guards)
- [x] Executed against `.env.local`; generated `MORNING_TODO.md` with all public funding addresses and SPEC §10 checklist (zero secrets)
- [x] Verified: `.env.local` git-ignored (`0600`), zero secrets in git diff, 32/32 Vitest tests passing

### Phase 3: Smart Contracts (SPEC §5.4, §6.1, §6.3)
- [x] Official ENSv2 & Uniswap v4 Sepolia/chain addresses researched and recorded in `docs/ADDRESSES.md` + chain choice in `docs/DECISIONS.md`
- [x] `QuoteVerifier.sol` — EIP-712 risk-quote struct & signature verification library
- [x] `FleetController.sol` — onchain fleet state: generations, alive/pruned status, ENS verification / mirror relayer support, signer registry
- [x] `DarwinFeeHook.sol` — official BaseHook, HookMiner-mined deployment, dynamic fees, rejected-quote default fallback, pruning/EAC revocation rejection, bounded output rebates and native/ERC-20 claims
- [x] `StrategyShareToken.sol` — ERC-20 share token per generation with pro-rata hook rebate claim mechanism (`1e27` accumulator, fractional carry, native & ERC-20, 256-run fuzz conservation)
- [x] `SpeciationLauncher.sol` — deploys `StrategyShareToken`, integrates official Uniswap `continuous-clearing-auction` `v1.1.0`, routes clearing proceeds to child capital, seeds v4 pool with `DarwinFeeHook` at clearing price
- [x] Deploy & configure scripts under `contracts/script/` (`DeployCCAFactory.s.sol`, `DeployDarwinPool.s.sol`, `ConfigureFleet.s.sol`)
- [x] Foundry tests: 39 unit/integration/fuzz tests + 1 live Sepolia fork test (40/40 green); `forge fmt --check src test script` clean

#### Phase 3A verification — 2026-12-05

- Pinned official recursive dependencies; v4-core matches periphery's nested core revision.
- All 32 root Vitest tests pass; recursive workspace build, typecheck and tests pass.
- Sepolia fork deliberately skipped because `SEPOLIA_RPC_URL` was absent from the process environment; `.env.local` was never accessed in this run.
- Official sources disagree with three supplied ENS addresses; corrected artifact addresses and exact source URLs recorded. ADR-002 accepts co-location but does not claim live ENS integration was exercised.
- Rebate policy: tests configure 10 bps, owner may configure 0–100 bps; only positive unspecified output is charged, so exact-output swaps earn no rebate.
- Manual source review covered signature/domain validation, authorization, failed ENS reads, swap attribution reset and bounded return-delta accounting. No independent audit or deployed ENS permission/record mutation was performed.
- Antigravity independently reviewed Phase 3A contracts, verified `DarwinFeeHookForkTest::testSepoliaPoolManager` PASS live against Sepolia (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`), and pushed commits `f576d81..65d3199` to `origin main`.
- Phase 3B contracts, CCA, deployment scripts and live deployments remain out of scope.

### Phase 4: Shared Packages (SPEC §2, §4, §5, §6)
- [x] `packages/shared` — EIP-712 RiskQuote (416-byte canonical hookData), genome schema, all 4 HCS schemas, `test` & builder-excluding P&L scorer, verified constants (11 tests green)
- [x] `packages/hedera` — `@hashgraph/sdk`, `hedera-agent-kit`, `@hashgraphonline/standards-sdk` HCS-14, ERC-8004 EVM client, accounts/sweep, HCS ledger, Mirror Node client (22 tests green)
- [x] `packages/ens` — ENSv2 client: `fleet.darwinpool.eth` subregistry, EAC role bitmaps (`EACBaseRolesLib`), ERC-7930, ENSIP-25/26/28 (signed consent + EIP-1271)/31 + `darwinpool.*` records, live verification matrix, mainnet sync, mirror relayer (96 tests green)
- [x] `packages/uniswap` — `DarwinHookClient` (Universal Router v4 `hookData` + event decoding), `UniswapApiClient` (official Trading API + treasury bounds), `CcaClient` (`SpeciationLauncher` + `StrategyShareToken` + CCA v1.1.0) (96 tests green)
- [x] Verified: `pnpm -r --workspace-concurrency=2 build && typecheck && pnpm test` — 255/255 Vitest tests green

### Phase 5: Agent Runtime, Genomes, x402 Gateway & Hedging (SPEC §3, §4)
- [x] `agents/genomes` — starting genomes: `momentum-01`, `meanrev-02`, `naive-03` with distinct pricing models, LLM cadence, feature weights, spending policies, risk appetites
- [x] `agents/runtime` — AES-256-GCM keystore, live Pyth/Uniswap/SaucerSwap/Tavily feeds, x402-paid third-party inference & data buyer (+ Gemini fallback), EIP-712 pricing engine, HCS `DECISIONS` & `PNL_LEDGER` logging, ADR-003 & ADR-004 accepted
- [x] SaucerSwap V2 hedging & conditional order management + hard guardrails (per-trade cap, per-epoch cap, EIP-191 human approval gate) logging allowed/blocked/pending/approved actions (286/286 Vitest green)
- [x] `services/x402-gateway` — `GET /v1/quote`, `POST /v1/feedback`, Blocky402 x402 v2 middleware on Hedera (testnet + mainnet config), A2A agent cards, UCP manifest, guardrail approval endpoints, non-builder vs `test` traffic tagging (20 HTTP integration tests green)
- [x] Verified: `pnpm -r --workspace-concurrency=2 build && typecheck && pnpm test` — 306/306 Vitest tests green

### Phase 6: EvolutionEngine (SPEC §7)
- [x] `agents/evolution` — configurable epoch length (600s demo / 86400s live), HCS-only `PNL_LEDGER` scoring excluding `test` traffic & builder counterparties (`netMargin`, reputation, quote accuracy)
- [x] Prune workflow: revoke EAC roles, set `darwinpool.status=pruned`, remove hook signer, sweep remaining balance to treasury
- [x] Speciate workflow: Gaussian genome mutation + occasional model swap, create Hedera account, mint ENS subname + parent->child delegated EAC roles, register ERC-8004 + HCS-14, launch `SpeciationLauncher` / CCA
- [x] Idempotent & crash-resumable checkpoint state store (`EpochCheckpointStore`) logging every step to HCS `EVOLUTION` topic
- [x] Admin-protected manual "Close Epoch" trigger (`timingSafeEqual` + concurrency mutex)
- [x] Verified: full lifecycle & crash-resume tests green (315/315 Vitest green)

### Phase 7: Indexer & Web App (SPEC §8)
- [x] `services/indexer` — Postgres (`darwinpool_*`) schema + `PostgresIndexerStore`, live HCS Mirror Node & EVM/ENS event ingestors, REST API on port `3412` strictly excluding `test` & builder revenue from judge P&L (14 tests green; 329/329 Vitest total)
- [x] `apps/web` — Next.js 15 + Tailwind on port `3410`, zero hard-coded demo values, all 5 server API routes + all 6 SPEC §8 pages:
  - [x] Fleet Tree page (live ENSv2 subtree, alive/pruned/generations, live RPC record resolution, ENSIP-25/26/28/31 pass/fail checks)
  - [x] Agent page (live HCS P&L, HashScan links, decision log, genome, reputation, hook rebates, human guardrail approval UI)
  - [x] Buy a Quote page (wallet connect or capped burner labelled `test`, real x402 quote purchase, live tx + HCS entry)
  - [x] Hook Playground page (simulate & execute swap via `DarwinFeeHook`, fresh quote vs no quote vs pruned agent `QuoteRejected`)
  - [x] Evolution page (epoch history, admin "Close Epoch" trigger, CCA auction status per child)
  - [x] Backtest page (LVR replay charts & tables)
- [x] Playwright E2E tests (`--workers=1`) passing — 6/6 green in 6.0s via local Chrome (`next build` green)

### Phase 8: Public Client / MCP, Backtest & Docs (SPEC §3.3, §6.4, §9)
- [x] `packages/client` — publish-ready npm package (`@darwinpool/client` v0.1.0) + MCP server (`darwinpool_risk_quote`, `darwinpool_fleet_status`, `darwinpool_submit_feedback`, stdio & HTTP port `3413`) + Discord install snippet (5 tests green)
- [x] `backtest/` — real historical mainnet ETH/USDC Uniswap v3 swap replay (`0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640`, blocks `26559854–26560454`, 2,530 swaps) comparing fixed 0.05% vs `DarwinFeeHook`, generating `summary.json`, `lvr-comparison.svg`, `table.md` (4 tests green; 338/338 Vitest total)
- [x] `README.md` — pitch, architecture diagram, setup, economic model, agent decision-making, guardrails, contract table with exact file & line links, real mainnet backtest chart & table, `@darwinpool/client` & MCP snippet, explorer/ENS links
- [x] `FEEDBACK.md` — detailed Uniswap v4 + CCA v1.1.0 + Trading API v1 feedback
- [x] `docs/ARCHITECTURE.md`, `docs/ECONOMICS.md`, `docs/SECURITY.md`, `docs/DEMO.md` (3:00–3:30 human voiceover script), `docs/ADDRESSES.md`, `docs/DECISIONS.md`
- [x] `AI_DISCLOSURE.md` fully updated through Phase 8

### Phase 9: Deployment & Real Epoch Run
- [ ] Deploy contracts to Ethereum Sepolia (and any required reference contracts like CCA / ERC-8004 if missing), verify on explorer, record in `docs/ADDRESSES.md`
- [ ] Set up Hedera testnet accounts, HCS topics, ERC-8004 & HCS-14 identities, 3 live starting agents
- [ ] Run real epoch on testnet/Sepolia: live quotes, hedging + guardrail logs, hook swaps (valid + pruned rejection), real epoch close (prune + speciate + CCA + v4 pool)
- [ ] Deploy/configure mainnet pieces where funded; document all remaining user-only funding/actions in `MORNING_TODO.md`

---

## SPEC §11 Definition of Done

- [ ] All contracts deployed and checked on block explorers; addresses recorded in `docs/ADDRESSES.md`
- [ ] 3 starting agents live, each with a Hedera account, ENS subname (Sepolia + mainnet), ERC-8004 entry and HCS-14 ID
- [ ] Real x402 revenue from at least one non-builder counterparty, plus agent-paid inference and data, all on HCS
- [ ] Hedging decisions on SaucerSwap, with guardrail blocks and human approvals logged
- [ ] DarwinFeeHook applying quote fees on Sepolia, rejecting pruned agents, paying rebates
- [ ] At least one real epoch close: one prune and one speciation with a cleared CCA auction and a seeded v4 pool
- [ ] Web app live on Vercel with no hard-coded values; Playwright tests passing
- [ ] Foundry and vitest test suites green in CI (GitHub Actions)
- [ ] README, FEEDBACK.md, SECURITY.md, DEMO.md, AI_DISCLOSURE.md complete

---

## Blockers & Notes

- *None yet.*
