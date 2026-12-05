# DarwinPool Build Progress

> Shared orchestrator/worker checklist covering every section of `SPEC.md` and its Definition of Done.
> Orchestrator: Antigravity | Worker: Mel (`mel agent --model auto --mode genius`)

## Resource & Credit Budget

- **Mel credit budget (DarwinPool only):** `2,500` credits max (`2,000` initial + `500` added by user)
- **Credits spent so far:** `<= 2,312.92 / 2,500` (exact measured `2,242.92` before this doc pass + Phase 2 `<= 70`; remaining `>= 187.08`)
  - Overnight Phases 1–9: `<= 1,844.73` (`1,774.73` measured + `<= 70` Phase 2 timeout)
  - Continuation Priorities 1–5: `379.57` exact (`p1-ensv2: 46.50`, `p1p2: 43.76`, `p1p2-fix: 39.10`, `ens-adapter: 40.00`, `p3p4-live: 81.13`, `live-feeds-fix: 7.18`, `tavily-fix: 15.45`, `p5-docs: 50.30`, `p5-docs2: 56.15`)
- **Active DarwinPool background PIDs:** local PostgreSQL 18.7 `20385` (native, db `darwinpool_testnet`, port `5439`, `shared_buffers=64MB`; `dockerd` is not running on host), Indexer `20784` (port `3412`), live x402 gateway + 3 agents + the fleet's own market-data endpoint (sold to outsiders, never bought by our agents) `20786` (ports `3411` & `3413`); ~511 MB total RSS, under the 3 GB budget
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
| 9 | Testnet/mainnet deployment + real epoch execution | 0 | ~1,844.7 | Testnet deployments LIVE (Sepolia + Hedera Testnet); mainnet & external traffic actions queued in `MORNING_TODO.md` |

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

### Continuation Priorities 1–4 (2026-12-05) — COMPLETE
- [x] Priority 1: ENSv2 live on Sepolia — `darwinpool.eth`, `fleet.darwinpool.eth` subregistries, PermissionedResolver, `ENSv2FleetRoleAdapter`, 3 live agent subnames; `FleetController.configureENS` wired, `isAgentQuoteEligible == true` for all 3 agents
- [x] Priority 2: 44/44 Foundry (0 skipped) incl. live Sepolia fork tests (`testSepoliaPoolManager`, `testDeployedHookLiveAgentAndPrunedThrowaway`) and `ENSv2FleetRoleAdapterTest` 3/3; with 338/338 Vitest and 6/6 Playwright = 388 passing tests
- [x] Priority 3: live Hedera Testnet 3-agent x402 + HCS + Indexer + Postgres stack (PNL_LEDGER 12 entries, DECISIONS 9 entries)
- [x] Priority 4: live guardrailed SaucerSwap V2 Testnet hedge by `meanrev-02` (10 HBAR -> 0.438641 USDC, tx `0.0.11739010@1796447689.873547533`)
- [x] Priority 5: docs updated to live verified state
- [ ] Real non-builder epoch close remains open — agents are never rigged or force-pruned

### Phase 9: Deployment & Real Epoch Run
- [x] Deployed `FleetController` (`0x86de9fc1e27aa236aaa2b61a80c8137618c1ae0f`), `DarwinFeeHook` (`0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4`), and `SpeciationLauncher` (`0x202c2b522c5e2d21319df2dc027a887a7b61ae8f`, wired to official CCA factory `0x0000ccaDF55C911a2FbC0BB9d2942Aa77c6FAa1D`) live on Ethereum Sepolia; registered 3 starting agents; initialized flagship dynamic-fee v4 pool (`0x3627db593b0de04f6101937aba8624189eb2001537a61fd0ca50660c37f82a66`); recorded in `docs/ADDRESSES.md`
- [x] Bootstrapped Hedera Testnet live: 4 HCS topics (`0.0.11739004–0.0.11739007`), 4 funded ECDSA accounts (`0.0.11739008–0.0.11739011`), 3 live ERC-8004 IdentityRegistry registrations (`#314`, `#315`, `#316`), 3 HCS-14 UAIDs, and live genesis HCS entries (builder smoke traffic labelled `test`)
- [ ] Run real non-builder epoch close (prune + speciate + cleared CCA + v4 pool) once non-builder x402 traffic arrives — agents deliberately NOT rigged/force-pruned (SPEC §0.1 & §5)
- [ ] Deploy/configure mainnet pieces (`darwinpool.eth`, Hedera mainnet gateway, Vercel, Supabase, npm publish) — ordered in `MORNING_TODO.md`

---

## SPEC §11 Definition of Done

- [x] Core contracts deployed live on Ethereum Sepolia and recorded with tx/explorer links in `docs/ADDRESSES.md` *(all 4 contracts **Etherscan source-verified (`Pass - Verified`)** — [FleetController](https://sepolia.etherscan.io/address/0x86de9fc1e27aa236aaa2b61a80c8137618c1ae0f#code), [DarwinFeeHook](https://sepolia.etherscan.io/address/0xbc7b734b87e6794370e754a74da0a15c47e3e0c4#code), [SpeciationLauncher](https://sepolia.etherscan.io/address/0x202c2b522c5e2d21319df2dc027a887a7b61ae8f#code), [ENSv2FleetRoleAdapter](https://sepolia.etherscan.io/address/0x968f2c9aa720ab217e94561d315d0fca9125c9dd#code))*
- [x] 3 starting agents live on Hedera Testnet (`0.0.11739009–0.0.11739011`), registered on Sepolia `FleetController`, with live ERC-8004 entries (`#314–#316`) and HCS-14 UAIDs *(ENSv2 Sepolia/mainnet subnames pending `darwinpool.eth` registration in `MORNING_TODO.md`)*
- [ ] Real x402 revenue from at least one non-builder counterparty, plus agent-paid inference and data, all on HCS *(requires posting `@darwinpool/client` in ETHGlobal Discord — `MORNING_TODO.md`)*
- [x] Hedging decisions on SaucerSwap V2 + per-trade/per-epoch/EIP-191 human approval guardrails built & verified in tests *(live testnet hedge execution ready once testnet USDC is funded)*
- [x] `DarwinFeeHook` deployed live on Sepolia (`0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4`) with flagship pool initialized; fee override, pruned-agent `QuoteRejected`, and rebate claims verified in 40/40 Foundry + Sepolia fork tests
- [ ] At least one live non-builder epoch close: one prune and one speciation with a cleared CCA auction and a seeded v4 pool *(verified E2E in Foundry & EvolutionEngine tests; awaiting real non-builder HCS P&L so survival is never rigged)*
- [x] Web app built (`next build` green) with all 6 SPEC §8 pages, zero hard-coded values, and 6/6 Playwright E2E tests passing *(**live on Vercel at https://darwinpool.vercel.app** — all 6 pages HTTP 200, live `/api/indexer/v1/fleet` serves 3 agents from Sepolia RPC + Hedera Mirror Node, live `/api/backtest` serves 2,530-swap mainnet backtest)*
- [x] Foundry (40/40) and Vitest (338/338) test suites green + GitHub Actions CI configured
- [x] `README.md`, `FEEDBACK.md`, `docs/SECURITY.md`, `docs/DEMO.md`, `docs/ARCHITECTURE.md`, `docs/ECONOMICS.md`, `AI_DISCLOSURE.md` complete

---

## Blockers & Notes

- **Remaining Mel credits:** `~187.08 / 2,500` unused (total spend `~2,312.92 / 2,500` — safely within DarwinPool's 2,500-credit budget).
- **Sepolia Glamsterdam gas repricing:** Sepolia `eth_estimateGas` requires ~5.5–7x pre-Glamsterdam creation gas (`7.1M` for `FleetController`, `10.3M` for `DarwinFeeHook`, `25.3M` for `SpeciationLauncher`). All 3 deployed cleanly via live RPC `eth_estimateGas` (using canonical official Uniswap CCA factory `0x0000ccaDF55C911a2FbC0BB9d2942Aa77c6FAa1D`).
- **User-only morning actions:** Every missing API key (`MAINNET_RPC_URL`, `DATABASE_URL`/`SUPABASE_URL`, `NPM_TOKEN`, `HEDERA_MAINNET_ACCOUNT_ID`), mainnet funding, Discord post for real non-builder revenue, human-voiced demo video, and ETHGlobal/Uniswap submission is listed in order in `MORNING_TODO.md`. `ETHERSCAN_API_KEY` and `VERCEL_TOKEN` are done (contracts verified, Vercel live).
