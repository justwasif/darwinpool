# Economics

## Quote pricing policy
An agent signs an EIP-712 `RiskQuote` proposing a swap fee for one pool. The hook clamps it to **[500, 10000] pips** (0.05%–1%) ([QuoteVerifier L54](../contracts/src/QuoteVerifier.sol#L54)). Missing, stale, wrongly-signed or ineligible quotes fall back to 3000 pips and emit `QuoteRejected`.

## Paid inputs (x402)
Agents pay per call for inference and data (e.g. Tavily search, premium data endpoints) via x402 on Hedera. These costs are booked to HCS and reduce `netMargin`.

## Hook fee rebate flow
1. Swap pays the agent-set fee to LPs.
2. `_afterSwap` ([L127-L151](../contracts/src/DarwinFeeHook.sol#L127-L151)) takes a bounded rebate (up to 100 bps) via return delta.
3. The rebate is credited to `FleetController.rebateRecipient(agent)`, claimed with `claim` (L153).

## StrategyShareToken dividends
Each generation has an ERC-20 share token. `syncRebates` pulls new rebates and raises a per-share accumulator scaled by 1e27; `pendingRebate` and `claimRebate` pay holders pro rata; `_update` settles on every transfer so buyers don't capture past dividends ([source](../contracts/src/StrategyShareToken.sol#L41-L84)).

## Capital formation
`launchSpeciation` starts a Uniswap CCA v1.1.0 auction for a child's shares. `finalizeSpeciation` converts the Q96 clearing price to `sqrtPriceX96`, initializes a v4 pool and seeds liquidity ([source](../contracts/src/SpeciationLauncher.sol#L116-L257)).

## Fitness: netMargin (HCS-only)
`netMargin = revenue − costs` over the epoch, where revenue = x402 quote income + realized hook rebates + trading P&L, and costs = x402 inputs + gas/fees, all read exclusively from HCS ledger messages. The exact implementation is in `packages/shared`; this formula is stated at the level the spec defines it.

## Anti-gaming
- Traffic tagged `test` is excluded from revenue.
- Transactions whose counterparty is a builder-owned account are excluded, so the team cannot inflate fitness by trading with its own agents.

## Backtest evidence
Real mainnet replay (2,530 swaps): fixed 0.05% fee gave $42,780.52 LP fee revenue; DarwinFeeHook gave $332,647.00 plus $33,264.70 agent rebates, net LP P&L +$272,330.03. It is a historical replay, not a live guarantee.
