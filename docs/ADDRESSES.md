# Deployment and integration addresses

No deployments or official sponsor addresses have been verified in Phase 1.
Blank cells mean **not yet verified / not deployed**, never a usable address.
Before adding any address, check the official deployment documentation on the
specific chain and put its exact source URL beside it (SPEC §0.3). For our own
deployments, link the verified explorer contract and the deployment transaction.
Never put private keys or mnemonic phrases here.

## Ethereum Sepolia — chain ID 11155111

ENSv2 and Uniswap v4 both publish Sepolia deployments (checked 2026-12-05).
The requested ENS documentation route currently renders Page Not Found; official
ENS deployment artifacts are the fallback evidence. Three supplied ENS addresses
have changed; do not configure contracts using the stale candidates below.
Documentation/artifact verification is not a live RPC or explorer-code check.

| Component | Address | Source URL | Verification / deployment notes |
|---|---|---|---|
| ENS registry | | | |
| ENSv2 ETHRegistry | `0x67b728a792e789a8978b30cf1b3b641f19354b43` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/ETHRegistry.json | Official artifact; replaces supplied stale candidate |
| ENSv2 ETHRegistrar | `0xa4449a0dd2b83007553d9b1d28b583a46a805a30` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/ETHRegistrar.json | Official artifact |
| ENSv2 BatchRegistrar | `0xfe2aab6df1cbff84534ce65d9e4a755ba02d6795` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/BatchRegistrar.json | Official artifact |
| ENSv2 UniversalResolver proxy | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/UpgradableUniversalResolverProxy.json | Matches supplied address; not a text resolver or fleet subregistry |
| Fleet subregistry | | | |
| ENS resolver / Enhanced Access Control | | | |
| Uniswap v4 PoolManager | `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| Uniswap v4 PositionManager | `0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| Uniswap v4 StateView | `0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| Uniswap Universal Router | `0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Original router; newer versions listed separately |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| CCA factory / reference deployment | | https://github.com/Uniswap/continuous-clearing-auction/tree/a0aabaa45d8677a4944fc04d5dea2c4b499b3d3a | Phase 3B pins official v1.1.0; deploy with DeployCCAFactory.s.sol if needed. No live deployment verified in this run; address intentionally blank. |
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
| ERC-8004 Identity registry | 0.0.7919997 | `0x8004A818BFB912233c491871b3d84c89A494BD9e` | https://github.com/erc-8004/erc-8004-contracts#hedera-testnet | Official reference deployment; Mirror Node contract record confirmed, not deleted |
| ERC-8004 Reputation registry | 0.0.7919998 | `0x8004B663056A597Dffe9eCcC1965A193B7388713` | https://github.com/erc-8004/erc-8004-contracts#hedera-testnet | Official reference deployment; Mirror Node contract record confirmed, not deleted |
| ERC-8004 Validation registry | | | https://github.com/erc-8004/erc-8004-contracts/blob/master/contracts/ValidationRegistryUpgradeable.sol | No official Hedera deployment verified; client requires explicit configured deployment |
| SaucerSwap V2 router | 0.0.1414040 | `0x0000000000000000000000000000000000159398` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official testnet table + Mirror Node contract record |
| SaucerSwap V2 factory | 0.0.1197038 | `0x00000000000000000000000000000000001243ee` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official testnet table + Mirror Node contract record |
| SaucerSwap V2 quoter | 0.0.1390002 | `0x00000000000000000000000000000000001535b2` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official testnet table + Mirror Node contract record |
| SaucerSwap hedge pool | | | | |
| USDC | | | | |
| WHBAR | | | | |
| Oracle (provider/feed to verify) | | | | |
| Blocky402 facilitator / settlement contracts (if any) | | | | |

Phase 4A verification (2026-12-05): deployment documentation was read from the
projects' official GitHub sources. Public Mirror Node `/api/v1/contracts/{id}`
returned HTTP 200, the listed EVM address, and `deleted: false` for each populated
Hedera registry / V2 contract. This verifies deployment records, not trading
liquidity, ABI execution, ownership, or successful funded transactions.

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
| SaucerSwap V2 router | 0.0.3949434 | `0x00000000000000000000000000000000003c437a` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official mainnet table + Mirror Node contract record |
| SaucerSwap V2 factory | 0.0.3946833 | `0x00000000000000000000000000000000003c3951` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official mainnet table + Mirror Node contract record |
| SaucerSwap V2 quoter | 0.0.3949424 | `0x00000000000000000000000000000000003c4370` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official mainnet table + Mirror Node contract record |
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
