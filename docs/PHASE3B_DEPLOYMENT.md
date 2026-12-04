# Phase 3B deployment configuration

Scripts consume **process environment only** and do not read environment files. Use a Foundry keystore or explicitly unlocked signer; never add private keys to these scripts or command lines. This phase compiles scripts and tests equivalent local contract deployments; it does not broadcast transactions.

| Script | Public environment inputs |
|---|---|
| `DeployCCAFactory.s.sol` | Optional `CCA_FACTORY`: reuse when nonzero and code exists; otherwise deploy the pinned official v1.1.0 factory |
| `DeployDarwinPool.s.sol` | `EVOLUTION_OPERATOR` (must match broadcast signer), `POOL_MANAGER`, `CCA_FACTORY` |
| `ConfigureFleet.s.sol` | `EVOLUTION_OPERATOR`, `FLEET_CONTROLLER`, `POOL_MANAGER`, `DARWIN_FEE_HOOK`, `FLAGSHIP_CURRENCY_A`, `FLAGSHIP_CURRENCY_B`, `FLAGSHIP_SQRT_PRICE_X96`, and signer/rebate recipient pairs below |

Starting agent inputs are `MOMENTUM_SIGNER` / `MOMENTUM_REBATE_RECIPIENT`, `MEANREV_SIGNER` / `MEANREV_REBATE_RECIPIENT`, and `NAIVE_SIGNER` / `NAIVE_REBATE_RECIPIENT`. The three initial registrations use ENS namehashes of momentum-01, meanrev-02 and naive-03 under fleet.darwinpool.eth. Live ENS resource IDs must match the configured registry/resolver convention (ADR-002); registering these hashes does not create ENS names or grant ENS roles.

Deployment order is CCA factory (if needed), DarwinPool contracts, then fleet configuration. DarwinFeeHook is mined against Foundry's CREATE2 deployer with exactly beforeInitialize, beforeSwap, afterSwap and afterSwapReturnDelta flags. The deployment grants SpeciationLauncher operator rights on FleetController. Flagship initialization sorts raw currency addresses, uses dynamic fees and tick spacing 60; the supplied square-root price is **token1/token0 in sorted order**, not input A/B order. Configuration can reuse matching agent registrations but the pool initialization itself is one-shot.

For each launch, ABI-encode the official `AuctionParameters` into `LaunchParams.ccaConfigData`. Both recipients must be the launcher; supply uses raw 18-decimal share units; prices use raw fundraising currency units per raw share unit, scaled by 2^96. Schedule bytes pack each step as uint24 mps followed by uint40 block count, totaling 10,000,000 mps. The block count must match endBlock-startBlock. Keep a nonzero LP budget (`capitalBps < 10000`). ERC-20 bidders approve canonical Permit2, then approve the auction as Permit2 spender; ETH bids use msg.value.

See ADR-005 for dividend snapshots, fixed full-range LP custody, rounding, currency constraints and unsuccessful-auction limitations. No address is a live deployment until a broadcast receipt and chain-code verification are recorded in ADDRESSES.md.
