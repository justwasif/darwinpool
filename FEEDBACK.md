# Building with Uniswap: Developer Feedback (`FEEDBACK.md`)

**Project:** DarwinPool — Evolutionary Multi-Agent Risk Pricing, Dynamic-Fee Uniswap v4 Hook & Continuous Clearing Auction Speciation  
**Event:** ETHGlobal Agentic Markets 2026 (Build with Uniswap Track)  
**Repository:** [`https://github.com/justwasif/darwinpool`](https://github.com/justwasif/darwinpool)

---

## Executive Summary

DarwinPool integrates three core layers of the modern Uniswap stack in production:
1. **Uniswap v4 Core & Periphery (`BaseHook`)** via [`contracts/src/DarwinFeeHook.sol`](contracts/src/DarwinFeeHook.sol) — an EIP-712 signed dynamic-fee override hook (`beforeSwap`) paired with a bounded agent rebate distributor (`afterSwap` + `afterSwapReturnDelta`).
2. **Uniswap Continuous Clearing Auction (`CCA v1.1.0`)** via [`contracts/src/SpeciationLauncher.sol`](contracts/src/SpeciationLauncher.sol) — an autonomous capital-formation auction that discovers a uniform clearing price for newly spawned child-agent strategy share tokens (`StrategyShareToken`) and seeds the resulting proceeds directly into a Uniswap v4 pool.
3. **Uniswap Trading API v1 (`/check_approval`, `/quote`, `/swap`)** — used by our treasury execution module for live multi-hop routing and guarded autonomous agent treasury rebalancing.

Below is our direct, concrete technical feedback from building, testing (40/40 Foundry tests including live Sepolia `PoolManager` fork tests and full CCA `v1.1.0` E2E tests), and backtesting against 2,530 real Ethereum Mainnet blocks.

---

## 1. Uniswap v4 Core & Periphery (`BaseHook`, `HookMiner`, `afterSwapReturnDelta`)

### 1.1 `HookMiner` Removal in Newer `v4-periphery` Revisions
- **What we encountered:** Many official tutorials, starter kits, and community examples still import `HookMiner` from `v4-periphery/src/utils/HookMiner.sol`. In recent `v4-periphery` revisions, `HookMiner` was removed or relocated without a deprecation stub, breaking downstream Foundry builds when upgrading `v4-periphery`.
- **How we solved it:** We pinned `v4-periphery` to commit `3779387e5d296f39df543d23524b050f89a62917` (which retains `BaseHook` and `HookMiner` alongside matching `v4-core`), and used `HookMiner.find` directly in [`contracts/script/DeployDarwinPool.s.sol`](contracts/script/DeployDarwinPool.s.sol#L21-L27) to mine exact permission bit flags (`BEFORE_INITIALIZE_FLAG | BEFORE_SWAP_FLAG | AFTER_SWAP_FLAG | AFTER_SWAP_RETURNS_DELTA_FLAG`) before deployment.
- **Recommendation for Uniswap Foundation:** Keep a canonical, lightweight `HookMiner` library inside `v4-periphery/src/utils/HookMiner.sol` (or `v4-core/test/utils/`) across all minor revisions so builders do not hit import breakage when pinning the latest periphery commit.

### 1.2 `afterSwapReturnDelta` Accounting Across Exact-Input vs. Exact-Output Swaps
- **What we encountered:** Implementing a bounded fee rebate in [`DarwinFeeHook._afterSwap`](contracts/src/DarwinFeeHook.sol#L127-L151) using `afterSwapReturnDelta` requires extreme care around the sign and currency orientation of `BalanceDelta`:
  - In **exact-input** swaps (`params.amountSpecified < 0`), the unspecified currency is the output token (`delta.amount1()` when `zeroForOne == true`, or `delta.amount0()` when `zeroForOne == false`), and the hook extracts a positive `int128` delta from the output leg via `poolManager.take(...)`.
  - In **exact-output** swaps (`params.amountSpecified > 0`), the unspecified currency flips to the input leg, and returning a non-zero delta alters the caller's required input amount rather than skimming from the output proceeds.
- **How we solved it:** In [`DarwinFeeHook.sol#L127-L151`](contracts/src/DarwinFeeHook.sol#L127-L151), we explicitly restrict `afterSwapReturnDelta` rebate extraction to exact-input swaps (`params.amountSpecified < 0`) where `unspecifiedAmount > 0`, cap the rebate strictly to `<= 100 bps` (and never exceeding 10% of the applied LP fee), call `poolManager.take(unspecifiedCurrency, address(this), rebateAmount)`, and credit the claimable balance to `fleetController.rebateRecipient(signer)`.
- **Recommendation for Uniswap Foundation:** Add an official `BaseDynamicFeeRebateHook` reference example in `v4-periphery` showing a side-by-side table of `BalanceDelta` signs for all 4 combinations of `(zeroForOne: true/false) x (amountSpecified: <0 / >0)` when `AFTER_SWAP_RETURNS_DELTA_FLAG` is enabled.

### 1.3 Dynamic Fee Override Flag (`LPFeeLibrary.OVERRIDE_FEE_FLAG`) & Graceful Fallback
- **What we encountered:** For dynamic-fee pools (`key.fee == LPFeeLibrary.DYNAMIC_FEE_FLAG`, i.e., `0x800000`), returning a per-swap fee from `_beforeSwap` requires bitwise OR-ing the fee in pips with `LPFeeLibrary.OVERRIDE_FEE_FLAG` (`0x400000`). If a hook reverts inside `_beforeSwap` when an external quote is stale or malformed, the entire swap fails—creating terrible UX for retail routers that do not attach `hookData`.
- **How we solved it:** [`DarwinFeeHook._beforeSwap`](contracts/src/DarwinFeeHook.sol#L82-L121) **never reverts normal swaps**. If `hookData` is empty, does not match the canonical 416-byte encoded payload, has an expired deadline, fails EIP-712 signature recovery, or comes from a pruned/ineligible agent in `FleetController`, the hook emits `QuoteRejected(poolId, signer, reason)` and cleanly falls back to `DEFAULT_FALLBACK_FEE = 3000` (30 bps) with `LPFeeLibrary.OVERRIDE_FEE_FLAG`.
- **Recommendation for Uniswap Foundation:** Document the "never revert on missing/expired `hookData` in public pools" pattern as a first-class best practice in the Uniswap v4 Hook Security Guide, alongside a standard `LPFeeLibrary.withOverrideFlag(uint24 feePips)` helper.

### 1.4 Solidity `0.8.26` + `via_ir` Compilation Ergonomics
- **What we encountered:** Combining `PoolKey`, `SwapParams`, EIP-712 `RiskQuote` struct decoding, and `BalanceDelta` unpacking inside `_beforeSwap` and `_afterSwap` easily triggers `Stack too deep` without `via_ir = true`. While `via_ir = true` resolves stack depth cleanly, it increases `forge test` compile times during rapid iteration.
- **How we solved it:** We isolated EIP-712 hashing and low-S ECDSA signature recovery into a stateless library ([`contracts/src/QuoteVerifier.sol`](contracts/src/QuoteVerifier.sol#L1-L57)) and separated hook payload decoding into [`DarwinFeeHook.decodeQuote`](contracts/src/DarwinFeeHook.sol#L78-L80).

---

## 2. Uniswap Continuous Clearing Auction (`CCA v1.1.0`)

### 2.1 Converting CCA `clearingPrice` (Q96 Raw Units) to Uniswap v4 `sqrtPriceX96`
- **What we encountered:** Integrating CCA `v1.1.0` (`ContinuousClearingAuctionFactory` / `ICCA`) directly into a Uniswap v4 liquidity seeder ([`contracts/src/SpeciationLauncher.sol`](contracts/src/SpeciationLauncher.sol#L1-L270)) surfaced a subtle fixed-point conversion challenge:
  - CCA's `clearingPrice()` is denominated in **Q96 currency-per-token in raw smallest units** (e.g., 6-decimal USDC raw units per 18-decimal `StrategyShareToken` raw unit, scaled by $2^{96}$).
  - Uniswap v4's `PoolManager.initialize(poolKey, sqrtPriceX96)` expects $\sqrt{\text{token1}/\text{token0}} \times 2^{96}$, where `token0` and `token1` are sorted lexicographically by address (`Currency.unwrap(currency0) < Currency.unwrap(currency1)`).
  - Depending on whether the newly deployed `StrategyShareToken` address sorts below or above the raised currency address (`currency`), the CCA `clearingPrice` either maps directly to $\text{price}_{1/0}$ (`token0 == shareToken`) or must be inverted as $2^{192} / \text{clearingPrice}$ (`token0 == currency`) before taking the square root and rescaling by $2^{48}$.
- **How we solved it:** We implemented a deterministic, overflow-safe converter and binary-search `sqrt` routine in [`SpeciationLauncher.poolKeyAndPrice`](contracts/src/SpeciationLauncher.sol#L208-L237) that checks `shareFirst = address(shareToken) < currency`, computes `ratioX96 = shareFirst ? clearingPrice : (uint256(1) << 192) / clearingPrice`, and bounds the resulting `sqrtPriceX96` strictly within `[TickMath.MIN_SQRT_PRICE + 1, TickMath.MAX_SQRT_PRICE - 1]`.
- **Recommendation for Uniswap Foundation:** Ship an official `CCAv4PriceAdapter.sol` helper library in the CCA repository that converts `(address token, address currency, uint256 clearingPriceQ96)` directly into a sorted `(PoolKey, uint160 sqrtPriceX96)` tuple for `PoolManager.initialize`.

### 2.2 `AuctionParameters` Validation & `onTokensReceived()` Lifecycle
- **What we encountered:** CCA `v1.1.0` requires strict invariant adherence on `AuctionParameters` (block schedule monotonicity `startBlock < endBlock <= claimBlock`, `tickSpacing` alignment with `floorPrice`, and exact `stepScheduleData` encoding) AND requires calling `ICCA(cca).onTokensReceived()` *after* transferring the auction supply to the newly created auction instance. Missing `onTokensReceived()` leaves the auction unactivated even though the tokens are sitting at the auction address.
- **How we solved it:** In [`SpeciationLauncher.launchSpeciation`](contracts/src/SpeciationLauncher.sol#L116-L165), we mint the auction supply + LP reserve of `StrategyShareToken` atomically, call `ICCAFactory.initializeDistribution(...)`, transfer the auction supply to the deployed CCA contract, and immediately invoke `ICCA(cca).onTokensReceived()` in the same transaction.
- **Recommendation for Uniswap Foundation:** Consider adding an overload on `ContinuousClearingAuctionFactory.initializeDistribution` that uses `transferFrom` (or Permit2) and calls `onTokensReceived()` internally so integrators cannot accidentally deploy a funded-but-unnotified auction.

---

## 3. Uniswap Trading API v1 (`/check_approval`, `/quote`, `/swap`)

### 3.1 Strengths for Autonomous Agent Guardrails
- The three-step separation between `/check_approval`, `/quote`, and `/swap` maps cleanly onto autonomous agent safety architectures. Because `/quote` returns explicit routing payloads, estimated gas, and slippage parameters *before* constructing calldata, our non-bypassable `SpendingGuard` can inspect the spender address, router target, and USD notional value before signing or broadcasting—or pause and require an EIP-191 human approval signature when a trade exceeds the autonomous threshold.

### 3.2 Actionable Improvements for Agentic Builders
1. **Testnet Parity & Sepolia Pool Discovery:** On Sepolia, `/quote` occasionally returns `404` / `NO_ROUTE` for pairs that have active Uniswap v4 liquidity when the v4 pool uses a custom hook address. Allowing `/quote` requests to pass an optional `v4PoolKeys: [...]` hint array would make custom-hook v4 pools immediately routable via the Trading API.
2. **Deterministic Simulation Metadata in `/swap`:** Returning an explicit `decodedCalldataSummary` (`{ router, spender, tokenIn, tokenOut, amountInMax, amountOutMin, deadline }`) alongside the raw `swap` transaction payload would allow hardware wallets and autonomous policy guards to verify transaction intent without maintaining separate ABI decoders for every Universal Router command byte.
