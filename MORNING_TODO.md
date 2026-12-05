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
| Hedera operator | Hedera testnet | 0xbc18B7c87f569b1435091b764030174De0e1BF52 / 0.0.11725191 | 100 test HBAR | https://portal.hedera.com/ |
| Fleet treasury | Hedera testnet | 0xDa8912F42693c2Ded88F46fCB77C7020E3346e53 / 0.0.11739008 | 100 test HBAR + test USDC | https://portal.hedera.com/ |
| Mainnet revenue account | Hedera mainnet | 0xEA109C7363a71741b56D72574A47BF91E8dF7aab | Small approved HBAR gas budget + USDC; start only after testnet works | https://www.hashpack.app/ |
| MOMENTUM_01 account | Hedera testnet | 0x37E7e1B59Bb92752355F102729f2d4Ee3caAF8c7 / 0.0.11739009 | 25 test HBAR + test USDC | https://portal.hedera.com/ |
| MEANREV_02 account | Hedera testnet | 0xF83769A40568bc9E4aAed96591C42cfD117B35f4 / 0.0.11739010 | 25 test HBAR + test USDC | https://portal.hedera.com/ |
| NAIVE_03 account | Hedera testnet | 0xcAe99dfdd6394d8EeB2f3e75f474d35c961eB396 / 0.0.11739011 | 25 test HBAR + test USDC | https://portal.hedera.com/ |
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

## Already Deployed Live Overnight (Phase 9)

All testnet addresses, topic IDs, and explorer links are recorded in `docs/ADDRESSES.md` and saved in `.env.local` (`0600`, git-ignored):
- **Ethereum Sepolia:**
  - `FleetController`: `0x86de9fc1e27aa236aaa2b61a80c8137618c1ae0f` (3 starting agents registered)
  - `DarwinFeeHook`: `0xbc7b734B87E6794370E754a74Da0a15C47e3E0c4` (CREATE2 mined flags `0x20C4`; flagship ETH/USDC v4 pool `0x3627db593b0de04f6101937aba8624189eb2001537a61fd0ca50660c37f82a66` initialized)
  - `SpeciationLauncher`: `0x202c2b522c5e2d21319df2dc027a887a7b61ae8f` (wired to official canonical Uniswap CCA Factory `0x0000ccaDF55C911a2FbC0BB9d2942Aa77c6FAa1D`)
- **Hedera Testnet:**
  - 4 live HCS Topics: `PNL_LEDGER=0.0.11739004`, `DECISIONS=0.0.11739005`, `REPUTATION=0.0.11739006`, `EVOLUTION=0.0.11739007`
  - 4 funded ECDSA Accounts (25 HBAR each): Treasury `0.0.11739008`, `momentum-01` `0.0.11739009`, `meanrev-02` `0.0.11739010`, `naive-03` `0.0.11739011`
  - 3 live ERC-8004 IdentityRegistry NFTs (`#314`, `#315`, `#316`) + HCS-14 UAIDs

## Exact Morning Launch Sequence

1. Add missing keys to `.env.local`: `ETHERSCAN_API_KEY`, `DATABASE_URL` (Supabase Postgres prefixed `darwinpool-`), `VERCEL_TOKEN`, `NPM_TOKEN`, `MAINNET_RPC_URL`, `HEDERA_MAINNET_ACCOUNT_ID`.
2. Verify Sepolia contracts on Etherscan with `ETHERSCAN_API_KEY` (`forge verify-contract`).
3. Register `darwinpool.eth` on Sepolia ENSv2 + Ethereum Mainnet and create `fleet.darwinpool.eth` subnames (`packages/ens`).
4. Deploy `apps/web` to Vercel (pointing `INDEXER_URL` & `GATEWAY_URL` at hosted indexer/gateway) and publish `packages/client` (`npm publish --access public`).
5. Post `@darwinpool/client` + MCP snippet (`packages/client/README.md`) in ETHGlobal Discord to attract genuine non-builder x402 calls, then trigger **Close Epoch** live on real HCS P&L.
6. Record the human-voiced 3:00–3:30 demo video (`docs/DEMO.md`), submit `FEEDBACK.md` to Uniswap, and submit on ETHGlobal.
