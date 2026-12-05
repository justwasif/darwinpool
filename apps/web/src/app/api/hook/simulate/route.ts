import { NextResponse } from 'next/server';
import {
  createPublicClient,
  decodeEventLog,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  isAddress,
  keccak256,
  parseAbi,
  parseAbiParameters,
  stringToHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { buildEtherscanTxUrl, getIndexerBaseUrl } from '@/lib/api';
import type { FleetAgent, HookSimulateResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Hook Playground backend (SPEC §8.4).
 *
 * Every scenario is a real simulation of the deployed DarwinFeeHook on Sepolia: we call
 * `beforeSwap` exactly as the Uniswap v4 PoolManager would (eth_simulateV1 / eth_call with
 * `from = PoolManager`) on the real flagship PoolKey, and report the fee the hook returns and
 * the QuoteApplied / QuoteRejected event it emits. Nothing here is computed off-chain.
 *
 *  - fresh:        a RiskQuote signed with the selected agent's own Sepolia signer key
 *  - pruned:       the same quote signed by a throwaway key that the FleetController does not
 *                  recognise, i.e. what a pruned agent's revoked signer looks like to the hook
 *  - no_hook_data: empty hookData, so the hook falls back to its default fee
 */

const HOOK_ABI = parseAbi([
  'function beforeSwap(address sender, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, bytes hookData) returns (bytes4, int256, uint24)',
  'event QuoteApplied(bytes32 indexed agentNode, bytes32 indexed poolId, uint24 feePips, uint256 toxicityBps)',
  'event QuoteRejected(address indexed signer, uint8 reason)',
]);

const REJECTION_REASONS = ['Malformed', 'InvalidSignature', 'Expired', 'WrongPool', 'Ineligible', 'Pruned'] as const;

const RISK_QUOTE_TYPES = {
  RiskQuote: [
    { name: 'agentNode', type: 'bytes32' },
    { name: 'poolId', type: 'bytes32' },
    { name: 'toxicityBps', type: 'uint256' },
    { name: 'expectedSlippageBps', type: 'uint256' },
    { name: 'volatility1hBps', type: 'uint256' },
    { name: 'recommendedFeePips', type: 'uint24' },
    { name: 'validUntil', type: 'uint64' },
    { name: 'reasoningHash', type: 'bytes32' },
  ],
} as const;

const DYNAMIC_FEE_FLAG = 0x800000;
const OVERRIDE_FEE_FLAG = 0x400000;
const DEFAULT_PLAYGROUND_FEE_BPS = 45;

interface HookSimulateBody {
  scenario?: 'fresh' | 'no_hook_data' | 'pruned';
  zeroForOne?: boolean;
  amountSpecified?: string;
  agentName?: string;
  customFeeBps?: number;
}

function addressEnv(value: string | undefined, fallback: Address): Address {
  return value && isAddress(value) ? (value as Address) : fallback;
}

function signerKeyFor(label: string): Hex | null {
  const envName = `${label.toUpperCase().replace(/-/g, '_')}_SEPOLIA_SIGNER_PRIVATE_KEY`;
  const raw = (process.env[envName] ?? '').trim();
  const key = raw.startsWith('0x') ? raw : raw ? `0x${raw}` : '';
  return /^0x[0-9a-fA-F]{64}$/.test(key) ? (key as Hex) : null;
}

function errorResponse(scenario: HookSimulateBody['scenario'], error: string, status: number) {
  return NextResponse.json(
    {
      scenario: scenario ?? 'fresh',
      poolId: '',
      zeroForOne: true,
      amountSpecified: '0',
      agentName: '',
      agentNode: '',
      hookAddress: '',
      hookData: '0x',
      expectedEvent: 'QuoteRejected',
      appliedFeeBps: 0,
      defaultFeeBps: 0,
      rebateAccruedWei: '0',
      rejectionReason: null,
      calldata: '0x',
      rpcSimulated: false,
      timestamp: new Date().toISOString(),
      error,
    } satisfies HookSimulateResponse,
    { status },
  );
}

export async function POST(request: Request): Promise<NextResponse<HookSimulateResponse>> {
  let body: HookSimulateBody = {};
  try {
    body = (await request.json()) as HookSimulateBody;
  } catch {
    return errorResponse(undefined, 'Invalid JSON request body', 400);
  }
  const scenario = body.scenario ?? 'fresh';
  const zeroForOne = body.zeroForOne ?? true;
  let amountSpecified = -1_000_000_000_000_000n; // exact-input 0.001 ETH
  try {
    if (body.amountSpecified) amountSpecified = BigInt(body.amountSpecified.trim());
  } catch {
    return errorResponse(scenario, 'amountSpecified must be an integer (wei)', 400);
  }

  const rpcUrl = process.env.SEPOLIA_RPC_URL || process.env.EVM_RPC_URL || '';
  const hookAddress = addressEnv(process.env.DARWIN_FEE_HOOK_ADDRESS, zeroAddress);
  if (!rpcUrl || hookAddress === zeroAddress) {
    return errorResponse(scenario, 'SEPOLIA_RPC_URL and DARWIN_FEE_HOOK_ADDRESS must be configured', 503);
  }
  const poolManager = addressEnv(process.env.UNISWAP_POOL_MANAGER_ADDRESS, '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543');
  const usdc = addressEnv(process.env.UNISWAP_USDC_ADDRESS, '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238');

  // The real flagship PoolKey (native ETH / USDC, dynamic fee, tickSpacing 60, DarwinFeeHook).
  const [currency0, currency1] = BigInt(zeroAddress) < BigInt(usdc) ? [zeroAddress, usdc] : [usdc, zeroAddress];
  const key = { currency0, currency1, fee: DYNAMIC_FEE_FLAG, tickSpacing: 60, hooks: hookAddress } as const;
  const poolId = keccak256(
    encodeAbiParameters(parseAbiParameters('address, address, uint24, int24, address'), [
      key.currency0,
      key.currency1,
      key.fee,
      key.tickSpacing,
      key.hooks,
    ]),
  );
  const expectedPoolId = (process.env.DARWIN_POOL_ID ?? '').toLowerCase();
  if (expectedPoolId && expectedPoolId !== poolId.toLowerCase()) {
    return errorResponse(scenario, `PoolKey mismatch: computed ${poolId}, configured ${expectedPoolId}`, 500);
  }

  // Resolve the agent from the live fleet (indexer → FleetController + ENS).
  let agent: FleetAgent | null = null;
  try {
    const res = await fetch(`${getIndexerBaseUrl()}/v1/fleet`, { cache: 'no-store' });
    if (res.ok) {
      const agents = ((await res.json()) as { agents?: FleetAgent[] }).agents ?? [];
      agent =
        (body.agentName ? agents.find((a) => a.ensName === body.agentName) : undefined) ??
        agents.find((a) => a.status === 'alive') ??
        null;
    }
  } catch {
    // handled below
  }
  if (scenario !== 'no_hook_data' && !agent) {
    return errorResponse(scenario, 'No live agent could be resolved from the fleet indexer', 503);
  }
  const agentName = agent?.ensName ?? '';
  const agentNode = (agent?.node ?? `0x${'0'.repeat(64)}`) as Hex;
  const label = agentName.split('.')[0] ?? '';

  const client = createPublicClient({ chain: sepolia, transport: http(rpcUrl, { timeout: 15_000 }) });

  let hookData: Hex = '0x';
  let quoteSigner: Address | null = null;
  let quoteSource = 'none (empty hookData)';
  const feeBps =
    typeof body.customFeeBps === 'number' && body.customFeeBps > 0 ? Math.round(body.customFeeBps) : DEFAULT_PLAYGROUND_FEE_BPS;

  if (scenario !== 'no_hook_data') {
    let signerKey: Hex | null;
    if (scenario === 'fresh') {
      signerKey = signerKeyFor(label);
      if (!signerKey) {
        return errorResponse(scenario, `Signer key for ${label} is not configured on the server`, 503);
      }
      quoteSource = `RiskQuote signed with ${agentName}'s registered Sepolia signer key`;
    } else {
      signerKey = generatePrivateKey();
      quoteSource = `Same RiskQuote signed by a throwaway key the FleetController does not recognise (a pruned agent's revoked signer looks identical to the hook)`;
    }
    const account = privateKeyToAccount(signerKey);
    quoteSigner = account.address;
    const block = await client.getBlock();
    const quote = {
      agentNode,
      poolId,
      toxicityBps: 0n,
      expectedSlippageBps: 0n,
      volatility1hBps: 0n,
      recommendedFeePips: feeBps * 100,
      validUntil: block.timestamp + 300n,
      reasoningHash: keccak256(stringToHex(`darwinpool-hook-playground:${scenario}:${block.number}`)),
    };
    const signature = await account.signTypedData({
      domain: { name: 'DarwinPool', version: '1', chainId: sepolia.id, verifyingContract: hookAddress },
      types: RISK_QUOTE_TYPES,
      primaryType: 'RiskQuote',
      message: quote,
    });
    hookData = encodeAbiParameters(
      [{ type: 'tuple', components: RISK_QUOTE_TYPES.RiskQuote }, { type: 'bytes' }],
      [quote, signature],
    );
  }

  const calldata = encodeFunctionData({
    abi: HOOK_ABI,
    functionName: 'beforeSwap',
    args: [zeroAddress, key, { zeroForOne, amountSpecified, sqrtPriceLimitX96: 0n }, hookData],
  });

  // Simulate as the PoolManager. eth_simulateV1 also returns the emitted logs; fall back to eth_call.
  let returnData: Hex | undefined;
  let logs: ReadonlyArray<{ address: Address; data: Hex; topics: readonly Hex[] }> = [];
  let simulationMethod = 'eth_simulateV1';
  try {
    const sim = await client.simulateCalls({ account: poolManager, calls: [{ to: hookAddress, data: calldata }] });
    const first = sim.results[0];
    if (!first || first.status !== 'success') throw new Error(first?.error?.message ?? 'simulation failed');
    returnData = first.data;
    logs = (first.logs ?? []) as typeof logs;
  } catch {
    simulationMethod = 'eth_call';
    try {
      const res = await client.call({ account: poolManager, to: hookAddress, data: calldata });
      returnData = res.data;
    } catch (err) {
      return errorResponse(scenario, `Hook simulation reverted: ${err instanceof Error ? err.message : String(err)}`, 502);
    }
  }
  if (!returnData) return errorResponse(scenario, 'Hook simulation returned no data', 502);

  const [, , feeWithFlag] = decodeFunctionResult({ abi: HOOK_ABI, functionName: 'beforeSwap', data: returnData });
  const appliedFeePips = Number(feeWithFlag) & ~OVERRIDE_FEE_FLAG;

  let event: HookSimulateResponse['expectedEvent'] = 'DefaultFallback';
  let rejectionReason: string | null = null;
  for (const log of logs) {
    if (log.address.toLowerCase() !== hookAddress.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: HOOK_ABI, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      if (decoded.eventName === 'QuoteApplied') event = 'QuoteApplied';
      if (decoded.eventName === 'QuoteRejected') {
        event = 'QuoteRejected';
        rejectionReason = `${REJECTION_REASONS[decoded.args.reason] ?? `reason ${decoded.args.reason}`} (signer ${decoded.args.signer})`;
      }
    } catch {
      // not one of ours
    }
  }
  if (simulationMethod === 'eth_call' && hookData !== '0x') {
    // No logs from eth_call: infer from the returned fee.
    event = appliedFeePips === feeBps * 100 ? 'QuoteApplied' : 'QuoteRejected';
    if (event === 'QuoteRejected') rejectionReason = 'Hook ignored the quote and returned its default fee (reason not available via eth_call)';
  }

  const defaultFeeBps = event === 'QuoteApplied' ? 30 : appliedFeePips / 100;
  return NextResponse.json({
    scenario,
    poolId,
    zeroForOne,
    amountSpecified: amountSpecified.toString(),
    agentName: agentName || '(none)',
    agentNode,
    hookAddress,
    hookData,
    expectedEvent: event,
    appliedFeeBps: appliedFeePips / 100,
    defaultFeeBps,
    // Rebates are accrued in afterSwap, which only runs inside a real swap; beforeSwap accrues nothing.
    rebateAccruedWei: '0',
    rejectionReason,
    calldata,
    rpcSimulated: true,
    rpcResult: `${simulationMethod} as PoolManager ${poolManager}; quote: ${quoteSource}${quoteSigner ? `; signer ${quoteSigner}` : ''}`,
    txHash: null,
    etherscanUrl: buildEtherscanTxUrl(hookAddress),
    timestamp: new Date().toISOString(),
  });
}
