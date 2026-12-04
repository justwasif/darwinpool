# DarwinPool: Build Specification

Read `IDEA.md` first. This file is the full build spec. **Everything here gets built. Nothing is cut, stubbed, or faked in the final product.** Mocks are allowed only inside automated tests.

---

## 0. Hard rules

1. **No fake counterparties, ever.** Revenue counts only when it comes from wallets the builder doesn't control. Never send money from our own wallets and call it revenue. Label builder-funded test traffic as `test` in the ledger and leave it out of the P&L shown to judges.
2. **No hard-coded values in the demo.** Every name, record, balance, fee, and P&L number in the UI is read live from the chain, the mirror node, or HCS.
3. **Check every contract address against official docs** (ENSv2, Uniswap v4 PoolManager / PositionManager / Universal Router / Permit2, CCA, ERC-8004 registries, SaucerSwap, Blocky402, oracles). Record each address and its source URL in `docs/ADDRESSES.md`. If an official deployment doesn't exist on our chain, deploy the official open-source contracts ourselves and say so.
4. **Secrets** live only in `.env.local` (git-ignored). Never commit a key. `.env.example` lists every variable with no values.
5. **Git:** small, frequent commits with conventional messages (`feat(hook): …`, `test(agents): …`, `docs: …`). Push after every commit. Never add a `Co-Authored-By` line. The history has to show steady work (ETHGlobal disqualifies large single commits).
6. **ETHGlobal AI rules:** keep `IDEA.md`, `SPEC.md`, `PROMPT.md` and all planning files committed. Keep `AI_DISCLOSURE.md` up to date, saying which files were AI-assisted.

---

## 1. Chains and networks

| Layer | Network | Why |
|---|---|---|
| Agent books, x402, HCS, SaucerSwap, ERC-8004 / HCS-14 | **Hedera testnet** for development; **Hedera mainnet** for the live revenue endpoint | Hedera prizes; mainnet revenue is a bonus |
| ENSv2 fleet + Uniswap v4 hook + CCA | **Ethereum Sepolia** | ENSv2 and Uniswap v4 on the **same chain**, so the hook can check an agent's ENS status onchain with no relayer. Confirm ENSv2 and v4 are on Sepolia; if CCA isn't, deploy it from the official repo. |
| Mainnet ENS names | **Ethereum mainnet**: `darwinpool.eth` (or the closest available name) plus fleet subnames whose records mirror Sepolia | ENS mainnet bonus |

If ENSv2 turns out not to be on Sepolia, pick the chain where ENSv2 *is* live and put the hook and CCA on that chain if Uniswap v4 is there. Otherwise add the **ENS mirror relayer** (§5.4). Write the decision down in `docs/DECISIONS.md`.

---

## 2. Repository layout (pnpm monorepo)

```
darwinpool/
├── IDEA.md  SPEC.md  PROMPT.md  PROGRESS.md  AI_DISCLOSURE.md  FEEDBACK.md  README.md
├── .env.example  .gitignore
├── contracts/                # Foundry
│   ├── src/
│   │   ├── DarwinFeeHook.sol         # Uniswap v4 dynamic-fee hook
│   │   ├── QuoteVerifier.sol         # EIP-712 risk-quote verification library
│   │   ├── FleetController.sol       # onchain fleet state: generations, status, signer set
│   │   ├── StrategyShareToken.sol    # ERC-20 share token per generation (sold in CCA)
│   │   └── SpeciationLauncher.sol    # creates share token, CCA auction, and seeds v4 pool after clearing
│   ├── script/                       # deploy + configure scripts per network
│   └── test/                         # unit, fuzz, and fork tests
├── packages/
│   ├── shared/               # types, EIP-712 schema, genome schema, HCS message schemas, constants
│   ├── hedera/               # Hedera SDK + Agent Kit wrappers: accounts, HCS, HTS, mirror node
│   ├── ens/                  # ENSv2 client: subnames, EAC roles, ENSIP-25/26/28/31 records
│   ├── uniswap/              # v4 pool and hook client, Uniswap API client, CCA client
│   └── client/               # PUBLIC npm package + MCP server so other teams' agents can buy quotes
├── agents/
│   ├── runtime/              # agent process: pricing, quoting, hedging, spending policy
│   ├── genomes/              # starting genomes (momentum-01, meanrev-02, naive-03)
│   └── evolution/            # EvolutionEngine: epoch close, scoring, prune, speciate, mutate
├── services/
│   ├── x402-gateway/         # x402 resource server: sells risk quotes, A2A agent cards, UCP manifest
│   └── indexer/              # reads HCS + mirror node + EVM events into Postgres for the UI
├── apps/web/                 # Next.js dashboard and public live demo (deployed to Vercel)
├── backtest/                 # LVR replay: fixed fee vs DarwinFeeHook on historical swaps
└── docs/                     # ADDRESSES.md, DECISIONS.md, ARCHITECTURE.md, ECONOMICS.md, SECURITY.md, DEMO.md
```

Stack: TypeScript (Node 22), pnpm, Foundry, viem, `@hashgraph/sdk`, Hedera Agent Kit (`hedera-agent-kit`), Hashgraph Online standards SDK (HCS-10 / HCS-14), the official x402 packages, Next.js + Tailwind, Postgres (Supabase), vitest, Playwright.

---

## 3. The product sold: risk quotes

### 3.1 Quote endpoint
`GET /v1/quote?pool=<id>&side=<buy|sell>&size=<amount>` sits behind **x402**. Price is $0.001 USDC per call (set by each agent's genome and adjusted by its spending policy). The facilitator is **Blocky402** on Hedera. The response is:

```json
{
  "agent": "meanrev-02.fleet.darwinpool.eth",
  "pool": "...", "toxicity": 0.0-1.0, "expectedSlippageBps": 12,
  "volatility1h": 0.034, "liquidationRisk": {...},
  "recommendedFeePips": 4500, "validUntil": 1733450000,
  "reasoningHash": "0x…",      // hash of the decision record on HCS
  "signature": "0x…"           // EIP-712, verifiable by DarwinFeeHook
}
```

### 3.2 How an agent prices a quote
- **Inputs:** oracle prices (Supra / Chainlink / Pyth on Hedera, whichever is live; check), Uniswap and SaucerSwap pool state, recent swap flow, a news feed, and the LLM's judgement.
- **Paid inputs:** inference and at least one data feed are **bought over x402 from third-party providers**, paid from the agent's own Hedera account. Research and list real x402 inference and data sellers in `docs/DECISIONS.md`. If none on Hedera fit, buy from other teams' x402 services in this hackathon. A builder-run service is not an acceptable cost.
- The genome sets the model (cheap or expensive), how often it calls the LLM, the feature weights, the quote price, and its risk appetite.

### 3.3 Discovery
- An A2A agent card at `/.well-known/agent-card.json` for each agent.
- A UCP manifest plus a listing in at least one public agent directory or registry.
- An MCP server in `packages/client` exposing a `darwinpool_risk_quote` tool. It pays automatically over x402.
- ENSIP-26 records point to all of the above.

---

## 4. Hedera layer

### 4.1 Accounts
One Hedera account per agent (created by the EvolutionEngine at birth, with keys kept in the runtime's key store), one fleet treasury account, and one operator account.

### 4.2 HCS topics (one set for the whole fleet)
1. `PNL_LEDGER`: every revenue and cost event `{agent, kind: revenue|cost, category: quote|hookRebate|hedgePnL|inference|data|gas, amount, asset, counterparty, txId, chain, ts}`.
2. `DECISIONS`: every pricing and hedging decision `{agent, inputs hash, model, prompt hash, output, action, txId}`.
3. `REPUTATION`: ERC-8004-style feedback from counterparties, with a `/v1/feedback` endpoint so buyers can submit it.
4. `EVOLUTION`: epoch results, prunes, births, genome diffs.

### 4.3 Identity
Register each agent in the **ERC-8004** Identity, Reputation and Validation registries on Hedera; deploy the reference contracts if they aren't deployed. Give each agent an **HCS-14** Universal Agent ID. Link both from ENSIP-25 records.

### 4.4 DeFi actions (Smartest DeFi Agent)
- Each agent holds inventory and hedges it on **SaucerSwap** (V2) when its own quotes show rising risk.
- Order management: place, move and cancel limit-style orders as conditions change. Use SaucerSwap's native limit orders if they exist; otherwise the agent runs its own conditional orders and executes them as swaps when triggered. Every decision goes to the `DECISIONS` topic.
- **Guardrails:** per-trade and per-epoch spending caps enforced in code, plus a **human approval** step (a dashboard button or signed message) for any move above a set threshold. Log both allowed and blocked actions.

### 4.5 Mainnet
Once the system works on testnet, run the quote gateway on **Hedera mainnet** so it earns real revenue, however small. Record the mainnet accounts and topics in `docs/ADDRESSES.md`.

---

## 5. ENSv2 layer

### 5.1 Namespace
`darwinpool.eth` → `fleet.darwinpool.eth` (a subregistry) → one subname per agent, e.g. `meanrev-02.fleet.darwinpool.eth`, `meanrev-02-g2.fleet.darwinpool.eth`.

### 5.2 Records on each agent name
- **ENSIP-25:** link to the agent's ERC-8004 registry entry.
- **ENSIP-26:** agent text records for the MCP endpoint, A2A card URL, x402 quote URL, and a capability description.
- **ENSIP-28:** the accounts the agent operates (its Hedera account and its Sepolia signer), **each with that account's signed consent**. Find the exact signature format in the current ENSIP-28 spec and `ens-cli`.
- **ENSIP-31:** payment preferences (USDC on Hedera first, ETH on Sepolia second).
- Custom text records: `darwinpool.status` (`alive|pruned`), `darwinpool.generation`, `darwinpool.parent`, `darwinpool.genome` (hash plus URL), `darwinpool.pnl` (latest epoch net margin, with a link to the HCS message).

### 5.3 Enhanced Access Control
- Fleet root owner: the EvolutionEngine operator (later a multisig).
- Each living agent gets EAC roles to edit **only its own** quote and pricing records and to set its live signer.
- **Prune** revokes those roles onchain, sets status to `pruned`, and removes the agent from the hook's accepted signers.
- **Speciate** creates the child subname and gives it delegated roles. Where the docs allow, the parent agent passes record-editing rights to its child (agents sharing rights with each other).

### 5.4 How the hook reads ENS
`DarwinFeeHook` accepts a quote only if the signer resolves, through ENS on the same chain, to a `fleet.darwinpool.eth` subname whose status is `alive` and whose EAC signer role is active. If ENS and the hook end up on different chains, build an **ENS mirror relayer** that copies status and signer changes into `FleetController` and proves each update with the ENS transaction hash.

### 5.5 Mainnet
Register `darwinpool.eth` on Ethereum mainnet, create the fleet subnames, and keep their records in sync with Sepolia using the same EvolutionEngine.

---

## 6. Uniswap layer

### 6.1 DarwinFeeHook.sol (built on the official `v4-template` / v4-periphery `BaseHook`)
- Pools are created with the `DYNAMIC_FEE_FLAG`.
- **beforeSwap:** decode an EIP-712 risk quote from `hookData`, check the signature, freshness, and pool match, and check the signer is an `alive` fleet agent (§5.4). Then return the quote's fee with `OVERRIDE_FEE_FLAG`, clamped to [5 bps, 100 bps]. With no valid quote, use a conservative default fee, so routers that send no data still work.
- **afterSwap** (with return-delta permission): take a small hook fee and credit it to the quoting agent's balance in the hook (`claim()` sends it to the agent). This is a revenue line on HCS.
- Events: `QuoteApplied(agent, pool, feePips, toxicity)`, `QuoteRejected(signer, reason)`, `RebateAccrued`, `RebateClaimed`.
- Mine the hook address with `HookMiner` for the correct permission bits.
- Tests: unit tests, fuzz tests on fee clamping and signatures, a fork test against Sepolia PoolManager, and the **rejection path for a pruned agent**.

### 6.2 Uniswap API
Agents use the Uniswap API to rebalance the fleet treasury's LP range in the DarwinFeeHook pools and to swap the treasury's earnings across assets. Get an API key from the Uniswap developer portal (listed in `MORNING_TODO.md` if needed).

### 6.3 CCA speciation
When an agent speciates, `SpeciationLauncher`:
1. Deploys a `StrategyShareToken` for the child generation.
2. Opens a **Uniswap Continuous Clearing Auction** selling share tokens against ETH/USDC.
3. When the auction clears, sends the proceeds to the child's starting capital (for its inference budget, inventory and gas), and seeds a v4 pool (share token / USDC, with DarwinFeeHook) at the clearing price.
4. Share holders get a cut of the child's hook rebates (a pro-rata claim).

Use the official CCA contracts and docs; record the addresses.

### 6.4 Backtest
`backtest/` replays historical swaps from a real v3/v4 pool (ETH/USDC) and compares LP P&L under a fixed 0.05% fee against DarwinFeeHook fees from replayed agent quotes. It outputs a chart and table for the README, like an LVR study.

---

## 7. EvolutionEngine

- **Epoch length:** configurable (demo: 10 minutes; live: 24 hours).
- **Score:** `netMargin = (revenue − inference − data − gas − hedgeLoss) / capitalAllocated` for the epoch, computed **only** from HCS `PNL_LEDGER` messages, with `test` traffic excluded. Also used: reputation score and quote accuracy (realised versus predicted slippage).
- **Prune rule:** net margin below 0 for N epochs, or bottom of the fleet when the fleet is above its maximum size. The prune steps (§5.3) run as onchain transactions, and the remaining balance is swept to the treasury.
- **Speciate rule:** the top agent with net margin above a threshold spawns one child. The child's genome is the parent's genome with Gaussian mutation on numeric genes and occasional model or strategy swaps. Then: ENS subname + EAC roles + ERC-8004 + HCS-14 + Hedera account + CCA launch.
- Each step is idempotent and can resume after a crash. Every step is logged to the `EVOLUTION` topic.
- A manual **"Close Epoch"** trigger (admin-protected) for the live demo.

---

## 8. Web app (Next.js, deployed on Vercel): the live demo link

Pages:
1. **Fleet tree:** the ENSv2 subtree shown as a living family tree (alive, pruned, generations). Click a node to see its records, resolved live via RPC, with ENSIP-25/26/28/31 checks shown as passing or failing.
2. **Agent page:** live P&L from HCS, HashScan links for every transaction, decision log, genome, reputation, hook rebates.
3. **Buy a quote:** a judge connects a wallet (or uses a pre-funded burner with a capped budget, labelled `test`) and buys a real x402 quote, then sees the payment transaction and the HCS entry appear.
4. **Hook playground:** simulate and execute a swap through DarwinFeeHook, with or without a fresh quote, to see the fee change. A swap using a pruned agent's quote shows `QuoteRejected`.
5. **Evolution:** epoch history, a "Close Epoch" button (admin), and CCA auction status for each child.
6. **Backtest:** LVR results.

No hard-coded values. Everything comes from the indexer or straight from the chain.

---

## 9. Submission deliverables

- `README.md`: the pitch, architecture diagram, setup, **economic model**, **how agents decide**, the guardrails, a table of every contract with **file and line links** (for Uniswap's audit), and HashScan, Etherscan and ENS links.
- `FEEDBACK.md` (repo root) about building with Uniswap. The user submits it through the Uniswap feedback form.
- `docs/SECURITY.md`: key custody, spending controls, trusted services, known limits.
- `docs/DEMO.md`: a 3:00–3:30 video script (a human voiceover is required; no TTS; 720p or higher; not sped up).
- `AI_DISCLOSURE.md`.
- The `packages/client` npm package and MCP server, published with an install snippet to post in the ETHGlobal Discord for other teams.

---

## 10. Things only the user can do (keep these in `MORNING_TODO.md`)
- Fund the generated addresses: Hedera testnet (portal.hedera.com faucet), Sepolia ETH, Hedera mainnet HBAR/USDC, mainnet ETH for `darwinpool.eth`.
- Create a Hedera portal account if needed, a Uniswap API key, Supabase and Vercel projects, and an npm token.
- Post the client package in the ETHGlobal Discord and ask other teams to call the endpoint.
- Record the human-voiced demo video.
- Fill in the Uniswap feedback form and submit on ETHGlobal (Hedera, ENS, Uniswap).

---

## 11. Definition of done
- [ ] All contracts deployed and checked on block explorers; addresses recorded in `docs/ADDRESSES.md`
- [ ] 3 starting agents live, each with a Hedera account, ENS subname (Sepolia + mainnet), ERC-8004 entry and HCS-14 ID
- [ ] Real x402 revenue from at least one non-builder counterparty, plus agent-paid inference and data, all on HCS
- [ ] Hedging decisions on SaucerSwap, with guardrail blocks and human approvals logged
- [ ] DarwinFeeHook applying quote fees on Sepolia, rejecting pruned agents, paying rebates
- [ ] At least one real epoch close: one prune and one speciation with a cleared CCA auction and a seeded v4 pool
- [ ] Web app live on Vercel with no hard-coded values; Playwright tests passing
- [ ] Foundry and vitest test suites green in CI (GitHub Actions)
- [ ] README, FEEDBACK.md, SECURITY.md, DEMO.md, AI_DISCLOSURE.md complete
