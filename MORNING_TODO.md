# Morning TODO

Public information only. Secrets stay in .env.local. Funding amounts are suggestions, not automatic transfers.
Keys and EVM aliases are generated locally; no Hedera accounts have been created on-chain.
Use the matching ECDSA key when creating a Hedera account. An alias is not an account ID; record returned IDs in .env.local.

## Public funding table

| Role | Network | Public Address / Hedera Account ID (if known) | Suggested Funding | Faucet / Portal link |
| --- | --- | --- | --- | --- |
| Sepolia deployer | Ethereum Sepolia | 0x06E006977723eB6635bF2BE70D040c63030e23A4 | 0.5 test ETH | https://cloud.google.com/application/web3/faucet/ethereum/sepolia |
| Sepolia operator | Ethereum Sepolia | 0xc02eEE155D435b7C4CAC56C4a7B1867B1cBc0a2F | 0.1 test ETH | https://cloud.google.com/application/web3/faucet/ethereum/sepolia |
| Mainnet deployer | Ethereum mainnet | 0xbbfa21A3eA6520225865D099021A1BB217043541 | Only approved deployment gas; estimate first | https://ethereum.org/en/get-eth/ |
| ENS owner | Ethereum mainnet | 0x84D42317474E9d50F533E53Af507E64C484E3aFe | ETH for name registration/renewal + gas; check live price | https://app.ens.domains/ |
| ENS mirror relayer | Ethereum Sepolia | 0x65d5bb5f6e1395b86D2DB9509Ae24dE4e7586F3D | 0.05 test ETH if relayer is needed | https://cloud.google.com/application/web3/faucet/ethereum/sepolia |
| MOMENTUM_01 signer | Ethereum Sepolia | 0xb474f3fEE421D8b8eC11d84C9B9675cCadDC283f | 0.05 test ETH | https://cloud.google.com/application/web3/faucet/ethereum/sepolia |
| MEANREV_02 signer | Ethereum Sepolia | 0x7Af6494eDBD37176C01fADdd1E5eE2Cb41675A57 | 0.05 test ETH | https://cloud.google.com/application/web3/faucet/ethereum/sepolia |
| NAIVE_03 signer | Ethereum Sepolia | 0x647Cd73b4640453F6576Db4306B8da5Ca4B60ff8 | 0.05 test ETH | https://cloud.google.com/application/web3/faucet/ethereum/sepolia |
| Test buyer (builder-funded test traffic only) | Hedera testnet | 0xd3Ee6fae4677dCD2EC13bd107c3b18acEc4689CE | 10 test HBAR + test USDC; cap spend and exclude from revenue | https://portal.hedera.com/ |
| Hedera operator | Hedera testnet | 0xbc18B7c87f569b1435091b764030174De0e1BF52 | 100 test HBAR | https://portal.hedera.com/ |
| Fleet treasury | Hedera testnet | 0xDa8912F42693c2Ded88F46fCB77C7020E3346e53 | 100 test HBAR + test USDC | https://portal.hedera.com/ |
| Mainnet revenue account | Hedera mainnet | 0xEA109C7363a71741b56D72574A47BF91E8dF7aab | Small approved HBAR gas budget + USDC; start only after testnet works | https://www.hashpack.app/ |
| MOMENTUM_01 account | Hedera testnet | 0x37E7e1B59Bb92752355F102729f2d4Ee3caAF8c7 | 25 test HBAR + test USDC | https://portal.hedera.com/ |
| MEANREV_02 account | Hedera testnet | 0xF83769A40568bc9E4aAed96591C42cfD117B35f4 | 25 test HBAR + test USDC | https://portal.hedera.com/ |
| NAIVE_03 account | Hedera testnet | 0xcAe99dfdd6394d8EeB2f3e75f474d35c961eB396 | 25 test HBAR + test USDC | https://portal.hedera.com/ |
| Existing Hedera testnet account | Hedera testnet | 0xf817a6724286628f8FEf461327555a870FfBf996 / 0.0.11725191 | 100 test HBAR | https://portal.hedera.com/ |

## External credentials (presence only)

- [x] GEMINI_API_KEY — configured in .env.local
- [x] TAVILY_API_KEY — configured in .env.local
- [x] SEPOLIA_RPC_URL — configured in .env.local
- [ ] MAINNET_RPC_URL — missing
- [ ] ETHERSCAN_API_KEY — missing
- [x] UNISWAP_API_KEY — configured in .env.local
- [x] HEDERA_TESTNET_ACCOUNT_ID — configured in .env.local
- [ ] HEDERA_MAINNET_ACCOUNT_ID — missing
- [ ] DATABASE_URL / SUPABASE_URL — missing
- [ ] VERCEL_TOKEN — missing
- [ ] NPM_TOKEN — missing

## Ordered manual morning steps (SPEC §10)

1. Fund the public addresses above: Hedera testnet through https://portal.hedera.com/, Sepolia ETH, Hedera mainnet HBAR/USDC, and mainnet ETH for darwinpool.eth. Verify network and address before sending; mainnet is opt-in after testnet succeeds. Builder-funded buyer calls are test traffic, never real revenue.
2. Create missing API keys/accounts: Hedera portal and ECDSA accounts (save account IDs), Gemini, Tavily, Sepolia/mainnet RPC, Etherscan, Uniswap developer API (https://developers.uniswap.org/), Supabase database/project (https://supabase.com/), Vercel project/token (https://vercel.com/), and npm token (https://www.npmjs.com/). Put credentials only in .env.local; rerun to refresh presence checks.
3. After publishing packages/client, post its install snippet and MCP/endpoint instructions in the ETHGlobal Discord. Ask real non-builder agents/other teams to make paid calls; obtain genuine non-builder counterparties and do not count our own wallets as revenue.
4. Record a human-voiced 3:00–3:30 demo video at 720p or higher, following docs/DEMO.md (to be authored in Phase 8). No TTS and no sped-up footage.
5. Submit root FEEDBACK.md through the Uniswap feedback form, then submit the project and prizes on ETHGlobal: Hedera, ENS, and Uniswap.
