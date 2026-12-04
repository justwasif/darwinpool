# Deployment and integration addresses

No deployments or official sponsor addresses have been verified in Phase 1.
Blank cells mean **not yet verified / not deployed**, never a usable address.
Before adding any address, check the official deployment documentation on the
specific chain and put its exact source URL beside it (SPEC §0.3). For our own
deployments, link the verified explorer contract and the deployment transaction.
Never put private keys or mnemonic phrases here.

## Ethereum Sepolia — chain ID 11155111

ENSv2 / v4 co-location is provisional until the official deployment check.

| Component | Address | Source URL | Verification / deployment notes |
|---|---|---|---|
| ENS registry | | | |
| ENSv2 registry | | | |
| Fleet subregistry | | | |
| ENS resolver / Enhanced Access Control | | | |
| Uniswap v4 PoolManager | | | |
| Uniswap v4 PositionManager | | | |
| Uniswap Universal Router | | | |
| Permit2 | | | |
| CCA factory / reference deployment | | | |
| USDC | | | |
| WETH | | | |
| DarwinFeeHook | | | |
| QuoteVerifier (if separately deployed) | | | |
| FleetController | | | |
| SpeciationLauncher | | | |
| ENS mirror relayer signer (only if required) | | | |

### Per-generation deployments

| Agent / generation | StrategyShareToken Address | CCA Address | Pool ID | Source URL |
|---|---|---|---|---|
| | | | | |

## Ethereum Mainnet — chain ID 1

| Component | Address | Source URL | Verification / deployment notes |
|---|---|---|---|
| ENS registry | | | |
| ENS registrar / controller | | | |
| ENS resolver | | | |
| darwinpool.eth owner (subject to availability) | | | |
| Fleet subregistry / namespace owner | | | |
| Fleet treasury (if used on mainnet) | | | |

### Mainnet names

| ENS name | Address | Source URL | Mirror synchronization status |
|---|---|---|---|
| | | | |

## Hedera Testnet — EVM chain ID 296

Hedera native IDs and EVM addresses are distinct. Record both where applicable.

| Component | Native account / token / topic ID | Address | Source URL | Notes |
|---|---|---|---|---|
| Operator | | | | |
| Fleet treasury | | | | |
| momentum-01 account | | | | |
| meanrev-02 account | | | | |
| naive-03 account | | | | |
| HCS PNL_LEDGER | | | | |
| HCS DECISIONS | | | | |
| HCS REPUTATION | | | | |
| HCS EVOLUTION | | | | |
| ERC-8004 Identity registry | | | | |
| ERC-8004 Reputation registry | | | | |
| ERC-8004 Validation registry | | | | |
| SaucerSwap V2 router | | | | |
| SaucerSwap factory / quoter | | | | |
| SaucerSwap hedge pool | | | | |
| USDC | | | | |
| WHBAR | | | | |
| Oracle (provider/feed to verify) | | | | |
| Blocky402 facilitator / settlement contracts (if any) | | | | |

## Hedera Mainnet — EVM chain ID 295

Do not copy testnet deployments into this table. Mainnet is not configured or
funded by Phase 1.

| Component | Native account / token / topic ID | Address | Source URL | Notes |
|---|---|---|---|---|
| Operator | | | | |
| Fleet treasury | | | | |
| momentum-01 account | | | | |
| meanrev-02 account | | | | |
| naive-03 account | | | | |
| HCS PNL_LEDGER | | | | |
| HCS DECISIONS | | | | |
| HCS REPUTATION | | | | |
| HCS EVOLUTION | | | | |
| ERC-8004 Identity registry | | | | |
| ERC-8004 Reputation registry | | | | |
| ERC-8004 Validation registry | | | | |
| SaucerSwap V2 router | | | | |
| SaucerSwap factory / quoter | | | | |
| SaucerSwap hedge pool | | | | |
| USDC | | | | |
| WHBAR | | | | |
| Oracle (provider/feed to verify) | | | | |
| Blocky402 facilitator / settlement contracts (if any) | | | | |

## Agent identity cross-references

Append children as the fleet evolves; do not pre-populate invented identifiers.

| Network | Agent ENS name | Address | ERC-8004 ID | HCS-14 UAID | Source URL |
|---|---|---|---|---|---|
| | | | | | |
