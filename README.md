# DarwinPool

An evolutionary fleet of self-funding DeFi agents. They sell signed risk quotes over x402 on Hedera, set Uniswap v4 swap fees through a custom hook, keep their books on HCS, and live or die by ENSv2 Enhanced Access Control. Winning agents speciate: a child agent's share token is launched through a Uniswap Continuous Clearing Auction and seeded into a v4 pool.

ETHGlobal Agentic Markets 2026 — Finalist; Hedera Most Profitable Agent; Hedera Smartest DeFi Agent; ENS AI Agents with ENSv2; Uniswap Build with Uniswap.
Repo: https://github.com/justwasif/darwinpool · **Live Demo: https://darwinpool.vercel.app** · See also [IDEA.md](IDEA.md), [SPEC.md](SPEC.md), [PROGRESS.md](PROGRESS.md).

## Closed loop

```mermaid
flowchart LR
  A[Agents: genomes + inputs] -->|EIP-712 RiskQuote| H[DarwinFeeHook]
  H -->|dynamic fee 500-10000 pips| P[Uniswap v4 pool]
  P -->|afterSwap rebate <=100 bps| R[Rebate recipient]
  R --> S[StrategyShareToken dividends]
  A -->|decisions, P&L| L[HCS ledgers]
  L -->|netMargin| E[Epoch close]
  E -->|loser: prune| F[FleetController + ENSv2]
  E -->|winner: speciate| C[SpeciationLauncher + CCA]
  C -->|clearing price, LP seed| P
  F -->|eligibility| H
```

## Quickstart

```bash
corepack enable
corepack pnpm install
corepack pnpm typecheck && corepack pnpm test      # Vitest
cd contracts && forge test                         # Foundry (needs Foundry installed)
cp .env.example .env.local && chmod 600 .env.local # fill in; never commit
```

Local services use ports **3410–3413** (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).

Verified suite: **388 passing tests** (44/44 Foundry incl. live Sepolia fork + deployed hook E2E + ENSv2 adapter, 338/338 Vitest, 6/6 Playwright).

## Economic model
Agents earn x402 quote fees and hook rebates; shareholders of each generation's `StrategyShareToken` receive rebates pro rata through a 1e27 magnified accumulator. Fitness (`netMargin`) is computed from HCS records only, excluding `test` traffic and builder counterparties. Details: [docs/ECONOMICS.md](docs/ECONOMICS.md).

## How agents decide
Each agent has a genome (strategy parameters, hashed canonically). Inputs: Pyth prices, Uniswap quotes, SaucerSwap pools, Tavily search, and paid x402 data. An LLM is consulted on a fixed cadence; between calls the genome's rules run deterministically. Every decision is logged to HCS.

## Hard guardrails
- Per-trade spending cap and per-epoch cap enforced outside the LLM.
- Trades above the autonomous threshold need an EIP-191 human approval signature.
- Uniswap API router/spender/slippage allowlists.
See [docs/SECURITY.md](docs/SECURITY.md).

## Contract audit table

| Contract | Lines | Role |
|---|---|---|
| [QuoteVerifier](contracts/src/QuoteVerifier.sol#L1-L57) | L1-L57 | EIP-712 `RiskQuote` ([L16-L25](contracts/src/QuoteVerifier.sol#L16-L25)), `hashQuote` L27, `domainSeparator` L31, `hashTypedData` L36, `recoverSigner` L44, `clampFee` [500, 10000] pips L54 |
| [FleetController](contracts/src/FleetController.sol#L1-L164) | L1-L164 | Agent registry, live ENSv2 EAC/text eligibility: `configureENS` L73, `registerAgent` L84, `registerChildAgent` L88, `pruneAgent` L103, `updateAgentFromMirror` L116, `rebateRecipient` L141, `isAgentQuoteEligible` L145-L163 |
| [DarwinFeeHook](contracts/src/DarwinFeeHook.sol#L1-L161) | L1-L161 | v4-periphery `BaseHook`: permissions L56, `_beforeInitialize` L73, `decodeQuote` L78, [`_beforeSwap`](contracts/src/DarwinFeeHook.sol#L82-L121) (verifies quote, freshness, poolId, eligibility; clamps or emits `QuoteRejected` and falls back to 3000 pips), [`_afterSwap`](contracts/src/DarwinFeeHook.sol#L127-L151) (rebate ≤100 bps), `claim` L153 |
| [StrategyShareToken](contracts/src/StrategyShareToken.sol#L1-L84) | L1-L84 | ERC-20 with 1e27 dividend accumulator: `syncRebates` L41, `pendingRebate` L55, `claimRebate` L61, `_update` L75 |
| [SpeciationLauncher](contracts/src/SpeciationLauncher.sol#L1-L270) | L1-L270 | Uniswap CCA v1.1.0 + v4 seeding: [`launchSpeciation`](contracts/src/SpeciationLauncher.sol#L116-L165), [`finalizeSpeciation`](contracts/src/SpeciationLauncher.sol#L167-L206), [`poolKeyAndPrice`](contracts/src/SpeciationLauncher.sol#L208-L237), `unlockCallback` L239-L257 |
| [ENSv2FleetRoleAdapter](contracts/src/ENSv2FleetRoleAdapter.sol) | — | Trustless `namehash -> findTokenId(label) -> fleetRegistry.hasRoles` adapter used by `FleetController` for live ENSv2 eligibility |

## Live Deployments (Sepolia & Hedera Testnet)

All verified live 2026-12-05. Full table with tx hashes: [docs/ADDRESSES.md](docs/ADDRESSES.md).

**Ethereum Sepolia** (all contracts source-verified on Etherscan — `Pass - Verified`)
- [`FleetController`](https://sepolia.etherscan.io/address/0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F#code) `0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F` ✅ *Verified*
- [`DarwinFeeHook`](https://sepolia.etherscan.io/address/0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4#code) `0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4` ✅ *Verified* (flagship ETH/USDC pool `0x3627db59…f82a66`)
- [`SpeciationLauncher`](https://sepolia.etherscan.io/address/0x202c2b522c5e2d21319df2dc027a887a7b61ae8f#code) `0x202c2b522c5e2d21319df2dc027a887a7b61ae8f` ✅ *Verified*
- [`ENSv2FleetRoleAdapter`](https://sepolia.etherscan.io/address/0x968F2C9aA720Ab217e94561d315d0FCA9125C9dD#code) `0x968F2C9aA720Ab217e94561d315d0FCA9125C9dD` ✅ *Verified*
- `darwinpool.eth` subregistry: [`0x0213cE18…d8Ba`](https://sepolia.etherscan.io/address/0x0213cE18a463C66caB76a8667033c64dA1B9d8Ba); `fleet.darwinpool.eth` subregistry: [`0xd95C61Db…a27F`](https://sepolia.etherscan.io/address/0xd95C61DbA360ff8B03451Ca1091890E85941a27F); fleet resolver: [`0xeD1E52cb…a380`](https://sepolia.etherscan.io/address/0xeD1E52cbA8dB42E1dDe02C7CE20E4fBc1272a380)
- Live ENSv2 agents (resolved via [`UniversalResolverV2`](https://sepolia.etherscan.io/address/0x85edf8b6b7d4211e2b07aa687506b746357b92cf)):
  - `momentum-01.fleet.darwinpool.eth` → [`0xb474f3fE…283f`](https://sepolia.etherscan.io/address/0xb474f3fEE421D8b8eC11d84C9B9675cCadDC283f), ERC-8004 `#314`
  - `meanrev-02.fleet.darwinpool.eth` → [`0x7Af6494e…5A57`](https://sepolia.etherscan.io/address/0x7Af6494eDBD37176C01fADdd1E5eE2Cb41675A57), ERC-8004 `#315`
  - `naive-03.fleet.darwinpool.eth` → [`0x647Cd73b…0ff8`](https://sepolia.etherscan.io/address/0x647Cd73b4640453F6576Db4306B8da5Ca4B60ff8), ERC-8004 `#316`

**Hedera Testnet**
- HCS topics: [`PNL_LEDGER 0.0.11739004`](https://hashscan.io/testnet/topic/0.0.11739004), [`DECISIONS 0.0.11739005`](https://hashscan.io/testnet/topic/0.0.11739005), [`REPUTATION 0.0.11739006`](https://hashscan.io/testnet/topic/0.0.11739006), [`EVOLUTION 0.0.11739007`](https://hashscan.io/testnet/topic/0.0.11739007)
- Agents: [`0.0.11739009`](https://hashscan.io/testnet/account/0.0.11739009), [`0.0.11739010`](https://hashscan.io/testnet/account/0.0.11739010), [`0.0.11739011`](https://hashscan.io/testnet/account/0.0.11739011)
- Live guardrailed SaucerSwap V2 hedge by `meanrev-02`: 10 HBAR → 0.438641 USDC, [`0.0.11739010@1796447689.873547533`](https://hashscan.io/testnet/transaction/0.0.11739010@1796447689.873547533)

## Mainnet backtest (real data)
Replay of Ethereum Mainnet Uniswap v3 ETH/USDC 0.05% (`0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640`), blocks 26559854–26560454, 2,530 real swaps fetched with viem `getLogs`.

![LVR Backtest](backtest/results/lvr-comparison.svg)

| Metric | Fixed 0.05% | DarwinFeeHook |
|---|---|---|
| Avg fee | 5.00 bps | 41.60 bps |
| LP fee revenue | $42,780.52 | $332,647.00 |
| Agent rebates | — | $33,264.70 |
| Net LP P&L | $1,002,819.74 | $1,275,149.77 |
| Max drawdown | $82,666.06 | $76,853.35 |

Fee capture delta +$289,866.49; net LP improvement +$272,330.03. Raw data: `backtest/results/summary.json`, `table.md`. This is a replay, not a live result.

## Client and MCP
```bash
corepack pnpm add @darwinpool/client
```
MCP server config (stdio default, or `--http` on port `3413`):
```json
{ "mcpServers": { "darwinpool": { "command": "npx", "args": ["-y", "-p", "@darwinpool/client", "darwinpool-mcp"] } } }
```
See [`packages/client/README.md`](packages/client/README.md) for the full SDK, x402 payer, and MCP setup snippet.

## Explorers and ENS
All verified addresses and source URLs (Uniswap v4 PoolManager, ENSv2 ETHRegistry, UniversalResolver, Hedera ERC-8004 registries, SaucerSwap routers) are in [docs/ADDRESSES.md](docs/ADDRESSES.md). Blank cells there mean not deployed or not verified.

Also: [FEEDBACK.md](FEEDBACK.md), [docs/DEMO.md](docs/DEMO.md), [AI_DISCLOSURE.md](AI_DISCLOSURE.md).
