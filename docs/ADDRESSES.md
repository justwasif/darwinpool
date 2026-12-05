# Deployment and integration addresses

Verified live 2026-12-05. **Live demo: https://darwinpool.vercel.app** (Vercel project `wasifs-projects-c8df437b/darwinpool`, Next.js `15.5.29` / React `19.3.1`; all 6 SPEC §8 pages return HTTP 200, live `/api/indexer` and `/api/ens/resolve` serve Sepolia RPC + Hedera Testnet data).
Blank cells mean **not yet verified / not deployed**, never a usable address.
Before adding any address, check the official deployment documentation on the
specific chain and put its exact source URL beside it (SPEC §0.3). For our own
deployments, link the verified explorer contract and the deployment transaction.
Never put private keys or mnemonic phrases here.

## Ethereum Sepolia — chain ID 11155111

Deployer: `0x06E006977723eB6635bF2BE70D040c63030e23A4`. Root ENSv2 name `darwinpool.eth` resolves via Sepolia `UniversalResolverV2` to the deployer.
Official ENS deployment artifacts are the evidence for ENS base addresses; the DarwinPool rows below are our own live deployments with explorer and tx links.

| Component | Address | Source URL | Verification / deployment notes |
|---|---|---|---|
| ENS registry | | | |
| ENSv2 ETHRegistry | `0x67b728a792e789a8978b30cf1b3b641f19354b43` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/ETHRegistry.json | Official artifact; replaces supplied stale candidate |
| ENSv2 ETHRegistrar | `0xa4449a0dd2b83007553d9b1d28b583a46a805a30` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/ETHRegistrar.json | Official artifact |
| ENSv2 BatchRegistrar | `0xfe2aab6df1cbff84534ce65d9e4a755ba02d6795` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/BatchRegistrar.json | Official artifact |
| ENSv2 UniversalResolver proxy | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` | https://raw.githubusercontent.com/ensdomains/contracts-v2/main/contracts/deployments/sepolia/UpgradableUniversalResolverProxy.json | Matches supplied address; not a text resolver or fleet subregistry |
| ENSv2 UniversalResolverV2 | `0x85edf8b6b7d4211e2b07aa687506b746357b92cf` | https://sepolia.etherscan.io/address/0x85edf8b6b7d4211e2b07aa687506b746357b92cf | Live; resolves `darwinpool.eth` and all agent subnames |
| `darwinpool.eth` subregistry (`UserRegistryImpl` proxy) | `0x0213cE18a463C66caB76a8667033c64dA1B9d8Ba` | https://sepolia.etherscan.io/address/0x0213cE18a463C66caB76a8667033c64dA1B9d8Ba | Live; tx `0x7add5ada3e926a4c3a621aa8f072025d20b0b4b99a8e1f451abf2ee679b6eafa` |
| `fleet.darwinpool.eth` subregistry (`UserRegistryImpl` proxy) | `0xd95C61DbA360ff8B03451Ca1091890E85941a27F` | https://sepolia.etherscan.io/address/0xd95C61DbA360ff8B03451Ca1091890E85941a27F | Live; tx `0x5a278c3a5353faa25859bf8a2582ae8900d3b982cfb5fd2b64f88bb2167356d1`; `fleet.darwinpool.eth` resolves to `FleetController` |
| Fleet resolver (`PermissionedResolverImpl` proxy) | `0xeD1E52cbA8dB42E1dDe02C7CE20E4fBc1272a380` | https://sepolia.etherscan.io/address/0xeD1E52cbA8dB42E1dDe02C7CE20E4fBc1272a380 | Live; tx `0x8f1e012d469a23671af737214fb2356248f8f5c9145c825757c798c064864e0e`; hosts ENSIP-25/26/28/31, `darwinpool.*` records and per-key `authorizeTextRoles` grants for all 3 agents |
| ENSv2FleetRoleAdapter | `0x968F2C9aA720Ab217e94561d315d0FCA9125C9dD` | https://sepolia.etherscan.io/address/0x968F2C9aA720Ab217e94561d315d0FCA9125C9dD#code | **Pass - Verified**; trustless `namehash -> findTokenId(label) -> fleetRegistry.hasRoles` adapter |
| Uniswap v4 PoolManager | `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| Uniswap v4 PositionManager | `0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| Uniswap v4 StateView | `0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| Uniswap Universal Router | `0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Original router; newer versions listed separately |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | https://docs.uniswap.org/contracts/v4/deployments#sepolia-11155111 | Official Sepolia table |
| CCA factory / reference deployment | `0x0000ccaDF55C911a2FbC0BB9d2942Aa77c6FAa1D` | https://sepolia.etherscan.io/address/0x0000ccaDF55C911a2FbC0BB9d2942Aa77c6FAa1D | Official canonical Uniswap ContinuousClearingAuctionFactory verified live on Sepolia (`eth_getCode` non-empty) |
| USDC | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | https://sepolia.etherscan.io/token/0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 | Circle Sepolia USDC used for flagship dynamic-fee v4 pool |
| WETH | | | |
| DarwinFeeHook | `0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4` | https://sepolia.etherscan.io/address/0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4#code | **Pass - Verified**; live via CREATE2 (hook flags `0x20C4`), tx `0xf927f9e790101a2f80c9ef98bbba8b4c158b3431ca0c6052ab989d1b20333ff8`; flagship ETH/USDC pool ID `0x3627db593b0de04f6101937aba8624189eb2001537a61fd0ca50660c37f82a66` initialized in tx `0x6353a8267d2ce9a7391068d393c450b81ccbd1b2e682edecfcb4a53cc930be6e`; live fork test confirms it applies a real `meanrev-02` quote and rejects a pruned throwaway signer |
| QuoteVerifier (library) | *(inlined in DarwinFeeHook)* | https://github.com/justwasif/darwinpool/blob/main/contracts/src/QuoteVerifier.sol | Internal Solidity library linked into `DarwinFeeHook` |
| FleetController | `0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F` | https://sepolia.etherscan.io/address/0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F#code | **Pass - Verified**, tx `0x0d781b471521b27be802191d842f24aafbf2f3773485aa731b0563e6c72f58bb`; 3 agents registered; ENS wired live via `configureENS(0x968F2C9aA720Ab217e94561d315d0FCA9125C9dD, 0xeD1E52cbA8dB42E1dDe02C7CE20E4fBc1272a380, 1 << 116)`; `isAgentQuoteEligible == true` for all 3 agents |
| SpeciationLauncher | `0x202c2b522c5e2d21319df2dc027a887a7b61ae8f` | https://sepolia.etherscan.io/address/0x202c2b522c5e2d21319df2dc027a887a7b61ae8f#code | **Pass - Verified**, tx `0x090fe3c700a19e51f2f19654826097212dfa678234724280c877b71704155166`; wired to canonical CCA factory |
| ENS mirror relayer signer (only if required) | | | |

### Live ENSv2 agent subnames (Sepolia)

All resolve via `UniversalResolverV2`, `darwinpool.status=alive`, EAC `ROLE_LIVE_SIGNER` granted, ENSIP-25/26/28/31 verified.

| ENS name | Address | Hedera account | ERC-8004 ID |
|---|---|---|---|
| `momentum-01.fleet.darwinpool.eth` | `0xb474f3fEE421D8b8eC11d84C9B9675cCadDC283f` | `0.0.11739009` | `#314` |
| `meanrev-02.fleet.darwinpool.eth` | `0x7Af6494eDBD37176C01fADdd1E5eE2Cb41675A57` | `0.0.11739010` | `#315` |
| `naive-03.fleet.darwinpool.eth` | `0x647Cd73b4640453F6576Db4306B8da5Ca4B60ff8` | `0.0.11739011` | `#316` |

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

Hedera native IDs and EVM addresses are distinct. Record both where applicable. All rows below are live.

| Component | Native account / token / topic ID | Address | Source URL | Notes |
|---|---|---|---|---|
| Operator | 0.0.11725191 | `0xf817a6724286628f8fef461327555a870ffbf996` | https://hashscan.io/testnet/account/0.0.11725191 | Funded operator account |
| Fleet treasury | 0.0.11739008 | `0xDa8912F42693c2Ded88F46fCB77C7020E3346e53` | https://hashscan.io/testnet/account/0.0.11739008 | Created live (25 HBAR), tx `0.0.11725191@1796441749.826379392` |
| momentum-01 account | 0.0.11739009 | `0x37E7e1B59Bb92752355F102729f2d4Ee3caAF8c7` | https://hashscan.io/testnet/account/0.0.11739009 | Funded with real testnet HBAR + USDC; USDC and WHBAR associated |
| meanrev-02 account | 0.0.11739010 | `0xF83769A40568bc9E4aAed96591C42cfD117B35f4` | https://hashscan.io/testnet/account/0.0.11739010 | Funded with real testnet HBAR + USDC; USDC and WHBAR associated |
| naive-03 account | 0.0.11739011 | `0xcAe99dfdd6394d8EeB2f3e75f474d35c961eB396` | https://hashscan.io/testnet/account/0.0.11739011 | Funded with real testnet HBAR + USDC; USDC and WHBAR associated |
| HCS PNL_LEDGER | 0.0.11739004 | — | https://hashscan.io/testnet/topic/0.0.11739004 | 12 live entries (`quote`, `hedgePnL`, `gas`, `data`, `inference`); builder verification entries tagged `trafficSource: "test"`, excluded from judge P&L |
| HCS DECISIONS | 0.0.11739005 | — | https://hashscan.io/testnet/topic/0.0.11739005 | 9 live entries (`price_quote` from all 3 agents, `hedge_order_place`, `hedge_swap_executed`) |
| HCS REPUTATION | 0.0.11739006 | — | https://hashscan.io/testnet/topic/0.0.11739006 | Live topic (`DarwinPool:REPUTATION:v1`) |
| HCS EVOLUTION | 0.0.11739007 | — | https://hashscan.io/testnet/topic/0.0.11739007 | seq #1 `epoch_start` |
| ERC-8004 Identity registry | 0.0.7919997 | `0x8004A818BFB912233c491871b3d84c89A494BD9e` | https://github.com/erc-8004/erc-8004-contracts#hedera-testnet | Official reference deployment; Mirror Node contract record confirmed, not deleted |
| ERC-8004 Reputation registry | 0.0.7919998 | `0x8004B663056A597Dffe9eCcC1965A193B7388713` | https://github.com/erc-8004/erc-8004-contracts#hedera-testnet | Official reference deployment; Mirror Node contract record confirmed, not deleted |
| ERC-8004 Validation registry | | | https://github.com/erc-8004/erc-8004-contracts/blob/master/contracts/ValidationRegistryUpgradeable.sol | No official Hedera deployment verified; client requires explicit configured deployment |
| SaucerSwap V2 router | 0.0.1414040 | `0x0000000000000000000000000000000000159398` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official testnet table + Mirror Node contract record |
| SaucerSwap V2 factory | 0.0.1197038 | `0x00000000000000000000000000000000001243ee` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official testnet table + Mirror Node contract record |
| SaucerSwap V2 quoter | 0.0.1390002 | `0x00000000000000000000000000000000001535b2` | https://raw.githubusercontent.com/saucerswaplabs/docs/main/developers/contracts.mdx | Official testnet table + Mirror Node contract record |
| SaucerSwap hedge pool (WHBAR/USDC, fee=1500) | 0.0.11736691 | `0x80A50F005517fF37550A9315FD8Cd790B2bD1860` | https://hashscan.io/testnet/contract/0.0.11736691 | Live hedge pool |
| USDC | 0.0.429274 | `0x0000000000000000000000000000000000068cda` | https://hashscan.io/testnet/token/0.0.429274 | Associated by all 3 agents |
| WHBAR token | 0.0.15058 | `0x0000000000000000000000000000000000003aD2` | https://hashscan.io/testnet/token/0.0.15058 | Associated by all 3 agents |
| WHBAR wrapper | 0.0.15057 | `0x0000000000000000000000000000000000003aD1` | https://hashscan.io/testnet/contract/0.0.15057 | |
| Oracle (provider/feed to verify) | | | | |
| Blocky402 facilitator | feePayer 0.0.7162784 | | https://api.testnet.blocky402.com | Live x402 USDC data payments by all 3 agents |
| Live guardrailed hedge | 0.0.11739010@1796447689.873547533 | | https://hashscan.io/testnet/transaction/0.0.11739010@1796447689.873547533 | `meanrev-02`: 10 HBAR -> 0.438641 USDC via SaucerSwap V2 Router `0.0.1414040`; HCS order placement `0.0.11725191@1796447687.189882743` |

Verification (2026-12-05): registry/V2 contract records were checked on the public Mirror Node
(`deleted: false`), and the live hedge, x402 payments, Gemini inference and EIP-712 quote decisions
were logged to HCS (`momentum-01` `0.0.11725191@1796448292.015408592`, `meanrev-02`
`0.0.11725191@1796448314.858279618`, `naive-03` `0.0.11725191@1796448343.295916508`).

## Hedera Mainnet — EVM chain ID 295

Do not copy testnet deployments into this table. Mainnet is not configured or
funded; rows stay blank until mainnet is funded and deployed.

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
| Hedera Testnet / Sepolia | `momentum-01.fleet.darwinpool.eth` | Sepolia `0xb474f3fEE421D8b8eC11d84C9B9675cCadDC283f` / Hedera `0.0.11739009` | `314` | `uaid:aid:985naGfcasSUBvgMrkMmMHMRakf9y1XnAJ6uGmWapXc4sQSSdqHQXyu4rCurJLFXRx;uid=314;registry=eip155:296:0x8004a818bfb912233c491871b3d84c89a494bd9e;proto=hcs-14;nativeId=hedera:testnet:0.0.11739009;domain=momentum-01.fleet.darwinpool.eth` | https://hashscan.io/testnet/transaction/0xac65c6542e90acadc4adbb3f709ec2fdcf88e68923d32934386e048d1bdd8346 |
| Hedera Testnet / Sepolia | `meanrev-02.fleet.darwinpool.eth` | Sepolia `0x7Af6494eDBD37176C01fADdd1E5eE2Cb41675A57` / Hedera `0.0.11739010` | `315` | `uaid:aid:tEG4EPBWBoRRQHmiHCiTSVopFKhywjKJVZHhfHcSXEWMw8Q1knyFuqt9E6HgyTRza;uid=315;registry=eip155:296:0x8004a818bfb912233c491871b3d84c89a494bd9e;proto=hcs-14;nativeId=hedera:testnet:0.0.11739010;domain=meanrev-02.fleet.darwinpool.eth` | https://hashscan.io/testnet/transaction/0xb894e1dd2858538c3cb478f072629fa169d1f3d09ff5de0dd300234c1f7060e8 |
| Hedera Testnet / Sepolia | `naive-03.fleet.darwinpool.eth` | Sepolia `0x647Cd73b4640453F6576Db4306B8da5Ca4B60ff8` / Hedera `0.0.11739011` | `316` | `uaid:aid:5v7cGSe5HXVorBxa6R2w5f9mBkGnfm4v5VWy9WAA9pfPGRAoVWVdZiyPHUnNJ6cQYV;uid=316;registry=eip155:296:0x8004a818bfb912233c491871b3d84c89a494bd9e;proto=hcs-14;nativeId=hedera:testnet:0.0.11739011;domain=naive-03.fleet.darwinpool.eth` | https://hashscan.io/testnet/transaction/0x1a6208377e1457a1c4fa1c2d707e73a2d5540246a0aebfba2b56251ec3f480a9 |
