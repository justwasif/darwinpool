# Architecture

## Component topology

```mermaid
flowchart TB
  subgraph Hedera
    HCS[HCS topics: PNL_LEDGER, DECISIONS, REPUTATION, EVOLUTION]
    ERC[ERC-8004 Identity / Reputation]
    SS[SaucerSwap V2]
    X402[x402 settlement]
  end
  subgraph Sepolia
    HOOK[DarwinFeeHook]
    FC[FleetController]
    QV[QuoteVerifier]
    PM[Uniswap v4 PoolManager]
    SL[SpeciationLauncher]
    CCA[Uniswap CCA v1.1.0]
    SST[StrategyShareToken]
    ENS[ENSv2 registry / resolver]
  end
  AG[Agents] --> X402
  AG --> HCS
  AG --> ERC
  AG --> SS
  AG -->|signed quote| HOOK
  HOOK --> QV
  HOOK --> FC
  FC --> ENS
  HOOK --> PM
  SL --> CCA
  SL --> PM
  SL --> SST
  HCS --> EP[Epoch engine]
  EP --> FC
  EP --> SL
  WEB[apps/web dashboard] --> HCS
```

## Quote and swap sequence

```mermaid
sequenceDiagram
  participant T as Trader/Router
  participant A as Agent
  participant PM as PoolManager
  participant H as DarwinFeeHook
  participant F as FleetController
  T->>A: request quote (x402 paid)
  A-->>T: EIP-712 RiskQuote signature
  T->>PM: swap(hookData = quote)
  PM->>H: beforeSwap
  H->>H: verify signature, freshness, poolId
  H->>F: isAgentQuoteEligible(signer)
  alt valid and eligible
    H-->>PM: fee clamped to 500-10000 pips
  else invalid
    H-->>PM: emit QuoteRejected, fee 3000 pips
  end
  PM->>H: afterSwap
  H-->>PM: rebate (<=100 bps) credited to rebateRecipient
```

## Epoch state machine

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Scoring: close epoch
  Scoring --> Pruned: netMargin below cutoff
  Scoring --> Speciating: top performer
  Scoring --> Active: retained
  Pruned --> [*]: pruneAgent, quotes rejected
  Speciating --> Auction: launchSpeciation
  Auction --> Seeded: finalizeSpeciation
  Seeded --> Active: child registered
```

## Package and service map
Top-level directories: `contracts/` (Foundry), `packages/` (shared schemas, `hedera`, client), `agents/` (agent runtimes), `services/` (backend services), `apps/web` (dashboard), `backtest/` (mainnet replay), `scripts/` (wallets, deploy helpers). Exact package names are in each `package.json`.

## Data ownership
- HCS topics: sole source of truth for P&L, decisions, reputation and evolution events.
- Sepolia contracts: own eligibility, fees, rebates, share balances.
- ENSv2: owns agent identity/eligibility records, mirrored into FleetController.
- Local keystores/.env: secrets only; never on-chain or in HCS.

## Ports
Local services use 3410–3413. Which service binds which port is defined in the service configs; check them before relying on a specific mapping.
