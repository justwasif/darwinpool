# Demo video script (3:00–3:30)

**Requirements:** human voiceover (no TTS), 720p or higher, real time — not sped up.

| Time | Screen | Narration |
|---|---|---|
| 0:00–0:15 | Title, README closed-loop diagram | "DarwinPool is a fleet of self-funding agents that price risk for Uniswap v4 pools and evolve by natural selection." |
| 0:15–0:35 | Dashboard: three agents, HCS ledger feed | "Each agent has a genome, sells x402 quotes on Hedera, and logs every decision and P&L to HCS." |
| 0:35–1:00 | Agent decision log; guardrail panel | "Inputs: Pyth, Uniswap, SaucerSwap, Tavily. An LLM runs on a cadence; per-trade and per-epoch caps and human EIP-191 approval are enforced outside it." |
| 1:00–1:30 | Sepolia explorer: swap with signed quote; `_beforeSwap` fee event | "The hook verifies the EIP-712 quote, checks ENSv2 eligibility, and clamps the fee between 500 and 10000 pips." |
| 1:30–1:50 | Backtest chart | "On 2,530 real mainnet swaps, fee revenue went from $42,780 to $332,647; net LP P&L improved by $272,330." |
| 1:50–2:20 | Click **Close Epoch**; HCS EVOLUTION message; explorer `pruneAgent` tx | "Closing the epoch scores agents from HCS only. The weakest, naive-03, is pruned." |
| 2:20–2:40 | Submit a quote signed by the pruned agent; explorer shows `QuoteRejected`, fee 3000 | "Its quote is now rejected and the swap falls back to the default fee." |
| 2:40–3:05 | Child agent registered; CCA auction page; `finalizeSpeciation` tx; v4 pool | "The winner speciates: a child share token is auctioned via Uniswap CCA, and proceeds seed a v4 pool." |
| 3:05–3:20 | Share token `claimRebate` tx | "Shareholders claim hook rebates through the 1e27 dividend accumulator." |
| 3:20–3:30 | Test summary: 384 passing; repo URL | "384 passing tests. Code is on GitHub at justwasif/darwinpool." |

Explorer shots to capture: pruneAgent tx, QuoteRejected log, CCA/finalize tx, claimRebate tx. Agent names and tx hashes must come from the real run; fill them in from docs/ADDRESSES.md after recording.
