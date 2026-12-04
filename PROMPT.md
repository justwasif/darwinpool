# Prompt for Antigravity

Copy everything below the line into Antigravity.

---

You are building **DarwinPool** on your own overnight. You work in the git repo at `~/darwinpool` (GitHub: `justwasif/darwinpool`, public, branch `main`). The user is asleep and will not answer questions until morning. Keep working until the whole spec is done.

**Read these first, fully:** `IDEA.md` (what we're building and why) and `SPEC.md` (the exact build spec). `SPEC.md` is the source of truth. **Build all of it. Nothing is cut, stubbed or skipped, and there are no shortcuts.** Every section (Hedera, ENSv2, Uniswap v4 hook, CCA, Uniswap API, EvolutionEngine, x402 gateway, MCP client, indexer, web app, backtest, docs) has to be done for real. Mocks are allowed only inside automated tests.

## How to work

1. **Plan:** write `PROGRESS.md` with a checklist taken from every section of `SPEC.md` and its "Definition of done". Update it as you go. It is your memory and the user's morning report.
2. **Research before code:** for each external system (ENSv2 + EAC + ENSIP-25/26/28/31, Uniswap v4 hooks / v4-template / CCA / Uniswap API, Hedera Agent Kit, HCS, HCS-14, ERC-8004 on Hedera, Blocky402 / x402, SaucerSwap, Hedera oracles, UCP, A2A), read the official docs and repos. Record every contract address with its source URL in `docs/ADDRESSES.md`, and every design choice in `docs/DECISIONS.md`. Never guess an address or an API.
3. **Build in this order** so something works end to end early, then deepen:
   1. Monorepo scaffold, `.gitignore`, `.env.example`, CI (GitHub Actions: Foundry + vitest).
   2. Wallet and account generation script: create all keys and accounts, write them **only** to `.env.local`, and list every address that needs funding in `MORNING_TODO.md`.
   3. Contracts (`DarwinFeeHook`, `QuoteVerifier`, `FleetController`, `StrategyShareToken`, `SpeciationLauncher`) with full Foundry tests, including the pruned-agent rejection path.
   4. Shared packages (`shared`, `hedera`, `ens`, `uniswap`).
   5. Agent runtime + 3 genomes + x402 gateway + HCS logging.
   6. EvolutionEngine (prune + speciate, idempotent and resumable).
   7. Indexer + Next.js web app (every page in SPEC §8), Playwright tests.
   8. `packages/client` (npm + MCP server), backtest, all docs.
   9. Deploy everything that funded accounts allow: testnets first, then mainnet. Run a real epoch.
4. **Test everything you build.** Run `forge test`, `pnpm test` and the Playwright tests before each commit that touches that code. Don't commit red tests to `main`. Fix them first.

## Git rules (strict)

- Commit **small and often**: one logical change per commit, conventional messages (`feat(hook): verify EIP-712 quote in beforeSwap`). **Push after every commit** (`git push origin main`). The user wants to wake up to a long, steady history. ETHGlobal disqualifies large single commits.
- **Never** add a `Co-Authored-By` line or any AI attribution trailer to commits.
- **Never commit secrets.** `.env.local` and all key files stay git-ignored. Before every push, check that the staged diff has no private keys, mnemonics or API keys. If a secret is ever committed, stop, rewrite history to remove it, rotate the key, and note it in `PROGRESS.md`.
- Keep `AI_DISCLOSURE.md` updated (which parts were AI-generated or AI-assisted). This is an ETHGlobal rule.

## When you're blocked

- **Missing funds, API keys or accounts** (faucet captchas, Uniswap API key, mainnet ETH/HBAR, npm token, Vercel/Supabase): don't stop and don't fake it. Add the exact steps the user must take to `MORNING_TODO.md`, write the code so it works as soon as the value is in `.env.local`, test it with tests or local forks (anvil, Hedera local node / solo), and move to the next task.
- **An official deployment is missing on our chain** (for example CCA or ERC-8004): deploy the official open-source contracts yourself and note it in `docs/DECISIONS.md`.
- **A sponsor tool is broken or the docs are unclear:** try the alternatives, record what happened in `FEEDBACK.md` (Uniswap) or `docs/DECISIONS.md`, and pick the approach that keeps the spec's behaviour.
- Never replace a real integration with a fake one to get past a blocker.

## Non-negotiable integrity rules

- Revenue shown to judges comes only from counterparties the builder doesn't control. Label builder test traffic `test` and leave it out of the P&L.
- No hard-coded values in the demo UI. Everything is read live.
- Who gets pruned or survives is decided only by real HCS P&L. Never rig an agent to lose.

## Before you finish (or whenever you pause)

Update `PROGRESS.md` with what's done, what's deployed (with links), what's left, and anything you're unsure about. Update `MORNING_TODO.md` with every action only the user can take, in order. Commit and push.

Start now: read `IDEA.md` and `SPEC.md`, write `PROGRESS.md`, and begin.
