# Morning TODO

## User-Only Actions Remaining (Top Priority)

1. `ETHERSCAN_API_KEY` — add to `.env.local` so Sepolia contracts can be source-verified.
2. Supabase `DATABASE_URL` + `VERCEL_TOKEN` — needed to host the indexer DB and deploy `apps/web`.
3. `NPM_TOKEN` + Discord post — publish `@darwinpool/client`, then post the install/MCP snippet in the ETHGlobal Discord so real non-builder traffic arrives before epoch close.
4. Mainnet ETH/HBAR — fund the mainnet accounts (opt-in, approved gas budget only).
5. Human-voiced 3:00–3:30 demo video at 720p+ following `docs/DEMO.md` (no TTS, no sped-up footage).
6. ETHGlobal submission (and Uniswap `FEEDBACK.md` form) before Sun Dec 6 09:00 AM EST.

---

Public information only. Secrets stay in .env.local. Funding amounts are suggestions, not automatic transfers.

## Already Live & Verified (2026-12-05)

Addresses, topics and links: `docs/ADDRESSES.md`.
- **ENSv2 live on Sepolia:** `darwinpool.eth`, `fleet.darwinpool.eth`, fleet PermissionedResolver, `ENSv2FleetRoleAdapter`, and 3 agent subnames (`momentum-01`, `meanrev-02`, `naive-03`); `FleetController` ENS wiring live and `isAgentQuoteEligible == true` for all 3.
- **Contracts on Sepolia:** `FleetController`, `DarwinFeeHook` (flagship pool initialized), `SpeciationLauncher`.
- **Tests:** 44/44 Foundry incl. live Sepolia fork test of the deployed hook (real `meanrev-02` quote applied, pruned throwaway signer rejected), 338/338 Vitest, 6/6 Playwright = 388 passing.
- **Hedera Testnet stack running:** 3 agents with x402 USDC data payments, Gemini inference and EIP-712 quotes; Indexer (port `3412`), x402 gateway (`3411`/`3413`) and native PostgreSQL 18.7 (`5439`).
- **Live guardrailed SaucerSwap V2 Testnet hedge:** `meanrev-02`, 10 HBAR -> 0.438641 USDC, tx `0.0.11739010@1796447689.873547533`.
- 4 HCS topics `0.0.11739004–0.0.11739007`, ERC-8004 `#314–#316`.
- Still open: real non-builder epoch close (never rigged).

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
| Hedera operator | Hedera testnet | 0xf817a6724286628f8fef461327555a870ffbf996 / 0.0.11725191 | 100 test HBAR | https://portal.hedera.com/ |
| Fleet treasury | Hedera testnet | 0xDa8912F42693c2Ded88F46fCB77C7020E3346e53 / 0.0.11739008 | 100 test HBAR + test USDC | https://portal.hedera.com/ |
| Mainnet revenue account | Hedera mainnet | 0xEA109C7363a71741b56D72574A47BF91E8dF7aab | Small approved HBAR gas budget + USDC; start only after testnet works | https://www.hashpack.app/ |
| MOMENTUM_01 account | Hedera testnet | 0x37E7e1B59Bb92752355F102729f2d4Ee3caAF8c7 / 0.0.11739009 | funded (HBAR + USDC) | https://portal.hedera.com/ |
| MEANREV_02 account | Hedera testnet | 0xF83769A40568bc9E4aAed96591C42cfD117B35f4 / 0.0.11739010 | funded (HBAR + USDC) | https://portal.hedera.com/ |
| NAIVE_03 account | Hedera testnet | 0xcAe99dfdd6394d8EeB2f3e75f474d35c961eB396 / 0.0.11739011 | funded (HBAR + USDC) | https://portal.hedera.com/ |

## External credentials (presence only)

- [x] GEMINI_API_KEY — configured in .env.local
- [x] TAVILY_API_KEY — configured in .env.local
- [x] SEPOLIA_RPC_URL — configured in .env.local
- [ ] MAINNET_RPC_URL — missing
- [ ] ETHERSCAN_API_KEY — missing
- [x] UNISWAP_API_KEY — configured in .env.local
- [x] HEDERA_TESTNET_ACCOUNT_ID — configured in .env.local
- [ ] HEDERA_MAINNET_ACCOUNT_ID — missing
- [ ] DATABASE_URL / SUPABASE_URL — missing (local PostgreSQL `darwinpool_testnet` is used meanwhile)
- [ ] VERCEL_TOKEN — missing
- [ ] NPM_TOKEN — missing

## Launch sequence once the user-only items are done

1. Verify Sepolia contracts on Etherscan with `ETHERSCAN_API_KEY` (`forge verify-contract`).
2. Deploy `apps/web` to Vercel (pointing `INDEXER_URL` & `GATEWAY_URL` at hosted services) and publish `packages/client` (`npm publish --access public`).
3. Post `@darwinpool/client` + MCP snippet (`packages/client/README.md`) in the ETHGlobal Discord; then trigger **Close Epoch** on real non-builder HCS P&L.
4. Record the demo video (`docs/DEMO.md`), submit `FEEDBACK.md` to Uniswap, and submit on ETHGlobal (Hedera, ENS, Uniswap).
