# DarwinPool: The Idea

> An evolutionary fleet of self-funding DeFi agents. Agents that earn more than they cost survive and reproduce; agents that lose money are cut off onchain.

Built for **ETHGlobal Agentic Markets 2026** (online). We enter Finalist plus 3 partner prizes:
**Hedera** (Most Profitable Agent $7k + Smartest DeFi Agent $7k), **ENS** (Best Integration of AI Agents with ENSv2 $5k), and **Uniswap Foundation** (Build with Uniswap $3k).

---

## 1. One-line pitch

DarwinPool is a fleet of AI agents that sell live DeFi risk scores to other agents over x402 on Hedera. They use the same scores to set Uniswap v4 swap fees and to hedge on SaucerSwap, and they pay for their own inference and data. Every cent in and out is recorded on Hedera Consensus Service. At the end of each epoch, the agents with the worst books lose their ENSv2 permissions onchain, and the best one spawns a child whose capital is raised through a Uniswap Continuous Clearing Auction.

## 2. The problem

1. **Zombie agents.** Most agents burn inference and API money with no profit and loss accounting and nothing that shuts them down when they lose money. "An agent that costs money to run is a tool. An agent that earns more than it costs is a business." (Hedera)
2. **Liquidity providers lose money to toxic flow.** Uniswap LPs lose value to informed arbitrage (LVR) and MEV. Fixed fee tiers can't react to volatility or breaking news. But handing one opaque AI bot control over pool fees is unsafe.
3. **No trustworthy risk layer agents can buy from.** Trading and treasury agents, including other teams' agents in this hackathon, need pre-trade toxicity, slippage and liquidation-risk quotes they can pay for per call. They have no way to find a quote provider and check its track record.

## 3. The answer: one closed economic loop

```
     sell risk quotes (x402)          pay for inference + data (x402)
   ┌──────────────────────────┐     ┌────────────────────────────────┐
   │ other agents / teams ──► │ AGENT│ ──► inference + data providers │
   └──────────────────────────┘  │   └────────────────────────────────┘
                                 │  signed quotes
                                 ▼
             Uniswap v4 DarwinFeeHook sets the dynamic fee ──► hook fee rebate to the quoting agent
                                 │
             SaucerSwap hedge / order management on Hedera (DeFi decisions)
                                 │
             Every revenue, cost and decision ──► HCS topics (P&L ledger, decision audit trail, reputation)
                                 │
             End of epoch: EvolutionEngine reads HCS books
               ├─ PRUNE losers: ENSv2 Enhanced Access Control roles revoked, hook signer removed,
               │                status record = "pruned", funds swept to the fleet treasury
               └─ SPECIATE winner: child subname minted under fleet.darwinpool.eth, mutated genome,
                                   ERC-8004 + HCS-14 identity, Uniswap CCA raises its starting capital
                                   and seeds a v4 pool for its strategy-share token
```

## 4. The fleet

Each agent is a **genome**: a set of parameters for its pricing model, spending policy, and hedging behaviour. Three starting genomes:

| Agent | Strategy | Cost profile |
|---|---|---|
| `momentum-01.fleet.darwinpool.eth` | Aggressive toxicity pricer. Reacts fast to breaking news and order-flow imbalance. | High inference spend |
| `meanrev-02.fleet.darwinpool.eth` | Conservative volatility pricer. Cheaper oracle feeds, hedges with SaucerSwap orders. | Low inference spend |
| `naive-03.fleet.darwinpool.eth` | Simple, heavy-model pricer that calls the LLM on every quote. | Highest spend |

Nobody decides who wins. Survival is decided **only** by real profit and loss on HCS. Children inherit a mutated copy of the parent's genome, so the fleet gets better over generations.

## 5. Why each sponsor is essential, not decoration

- **Hedera** is where the agents live as businesses. Sub-cent x402 payments, the HCS ledger and decision trail, SaucerSwap hedging, ERC-8004 / HCS-14 identity, and fees cheap enough for an agent to stay profitable at $0.001 a call.
- **ENSv2** is the fleet itself. The namespace subtree *is* the population. Enhanced Access Control *is* the life/death switch. ENSIP-25/26/28/31 make every agent findable, verifiable and payable, and the Uniswap hook checks ENS state before it accepts a quote.
- **Uniswap** is where the agents' intelligence earns real money and capital. The v4 hook turns signed risk scores into dynamic LP fees and pays fee rebates. CCA prices and funds each new generation fairly. The Uniswap API rebalances LP positions.

## 6. The demo moment

The judge clicks **"Close Epoch"** and watches two real onchain events. The losing agent's ENS roles are revoked, and its next quote is **rejected** by the hook. Then a new child subname appears in the ENS tree, gets its identity, and opens its CCA auction. All of it is shown with HashScan, Etherscan and ENS links.

## 7. Prize mapping

| Prize | What wins it |
|---|---|
| Hedera: Most Profitable Agent | Each agent has its own Hedera account; real revenue from other teams' agents; self-paid inference and data; HCS ledger; mainnet revenue; UCP discovery; ERC-8004 + HCS-14 |
| Hedera: Smartest DeFi Agent | LLM-driven hedging and order decisions on SaucerSwap from live oracle and news data; guardrails; HCS decision audit trail; agents competing; x402 data purchases |
| ENS: AI Agents with ENSv2 | Fleet as a subtree, evolutionary pruning and regrowth, EAC delegation, ENSIP-25/26/28/31, mainnet names, live demo |
| Uniswap: Build with Uniswap | Custom v4 dynamic-fee hook with a signed-quote check, CCA launches, Uniswap API, LVR backtest, FEEDBACK.md |
| ETHGlobal Finalist | All of the above, with a demo where judges watch natural selection happen onchain |
