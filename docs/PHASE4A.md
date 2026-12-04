# Phase 4A package contracts

`@darwinpool/shared` exports strict Zod wire schemas and TypeScript types. Onchain
`RiskQuote` quantities use bigint except uint24 fees (number); API quote quantities
use JSON numbers. The EIP-712 domain must identify the hook, not the library.
`encodeQuoteHookData` emits the canonical 416-byte Solidity tuple encoding;
decoding rejects alternative offsets, padding, signature lengths and trailing bytes.
Signing does not imply freshness, pool membership or fleet eligibility: the hook
checks those against chain state.

`hashGenome` validates the full genome, recursively sorts object keys by code-unit
order, and hashes UTF-8 JSON with keccak256. Root genomes use `parentId: null`.
Cadence is a positive integer count of quotes between LLM calls. Feature weights,
risk appetite and hedge fractions use [0,1]. Money fields are USDC-denominated
numbers. Ledger amounts are nonnegative magnitudes: hedge gains are revenue,
hedge losses are costs. `computeEpochBooks` requires one accounting asset and
positive capital; convert HBAR gas/data costs into that asset before scoring.
It excludes all test and builder-counterparty events, including costs, and never
silently sums different assets. Caller-supplied epoch/agent filters delimit books.

`@darwinpool/hedera` never reads environment files. Supply explicit configuration
and keep returned account keys in the runtime's secure key store. Close clients
after use. Account transfers use integer tinybars / HTS base units. A prune sweep
atomically transfers USDC and HBAR, retaining one HBAR by default as a maximum
transaction-fee reserve. Treasury must already be associated with USDC; frozen,
KYC-restricted, unassociated, or insufficient accounts fail through SDK receipts.

HCS fleet topics have submit keys. Publishing validates schemas and rejects
messages larger than 1024 UTF-8 bytes instead of allowing chunked ledger events
whose partial delivery could corrupt scoring. Store oversized decision content
elsewhere and publish its hash/reference. Mirror reading returns ordered raw
messages, decoded UTF-8, chunk metadata and sequence cursors; consumers of other
publishers' chunked messages must reassemble them before parsing ledger schemas.
Persist created topic IDs and published transaction IDs for recovery. Topic creation
can resume with existing IDs but cannot make network calls and local persistence
atomic; reconcile receipts after an interrupted request before retrying.

ERC-8004 writes check deployed code, simulate, submit, and wait for a successful
receipt. Registration returns the transaction receipt (including Registered logs),
not a guessed token ID. Validation has no verified default deployment: configure
its actual address explicitly. Mainnet registries likewise require configuration.
HCS-14 uses the official SDK for AID and DID UAIDs. Structural bindings alone do
not prove ownership; `verify` requires a caller-supplied live ENS/registry ownership
check and otherwise returns false. That callback is an integration trust boundary.

Agent Kit runs with the configured agent/operator account in autonomous mode,
an explicit tool allowlist, input-schema validation, and an asynchronous
`authorize` guardrail before invocation. Supply spending limits and human approval
checks there. Additional official/community DeFi plugins can be passed via
`plugins`; no fabricated swap tool is shipped. The installed official package
`hedera-agent-kit@3.8.2` is deprecated upstream. Its transitive LangGraph resolves
to newer releases requiring `@langchain/core/utils/uuid`; the root pins core 1.3.4
to repair the reproduced import failure. SDK 2.80.0 matches Agent Kit's own SDK
pin. Standards SDK uses extensionless declarations, requiring Bundler resolution
and skipLibCheck in this package; application source remains strict. Upstream
optional wallet/mobile/protobuf peer warnings remain and were not suppressed.

Verification uses real SDK transaction construction and official UAID/Agent Kit
APIs with network transports mocked only in tests. Public Mirror Node records
were checked for documented addresses; no funded transaction, swap, registry
registration, topic creation, ENS resolution or deployment was performed.
