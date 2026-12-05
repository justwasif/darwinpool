import { NextResponse } from 'next/server';
import {
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  isAddress,
  keccak256,
  namehash,
  parseAbi,
  parseAbiParameters,
  stringToHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';
import { buildEtherscanTxUrl, getIndexerBaseUrl } from '@/lib/api';
import type { FleetAgent, HookSimulateResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

const DARWIN_HOOK_ABI = parseAbi([
  'function DEFAULT_FEE_BPS() view returns (uint24)',
  'function simulateBeforeSwap(bytes32 poolId, bool zeroForOne, int256 amountSpecified, bytes hookData) view returns (uint24 appliedFeeBps, uint256 rebateAccrued, bool quoteApplied, string reason)',
  'function beforeSwap(address sender, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, bytes hookData) returns (bytes4, int128, uint24)',
]);

interface HookSimulateBody {
  scenario?: 'fresh' | 'no_hook_data' | 'pruned';
  poolId?: string;
  zeroForOne?: boolean;
  amountSpecified?: string;
  agentName?: string;
  customFeeBps?: number;
  hookDataOverride?: string;
}

export async function POST(request: Request): Promise<NextResponse<HookSimulateResponse>> {
  let body: HookSimulateBody = {};
  try {
    body = (await request.json()) as HookSimulateBody;
  } catch {
    return NextResponse.json(
      {
        scenario: 'no_hook_data',
        poolId: '',
        zeroForOne: true,
        amountSpecified: '0',
        agentName: '',
        agentNode: '',
        hookAddress: zeroAddress,
        hookData: '0x',
        expectedEvent: 'DefaultFallback',
        appliedFeeBps: 30,
        defaultFeeBps: 30,
        rebateAccruedWei: '0',
        rejectionReason: 'Invalid request body',
        calldata: '0x',
        rpcSimulated: false,
        timestamp: new Date().toISOString(),
        error: 'Invalid JSON request body',
      },
      { status: 400 },
    );
  }

  const scenario = body.scenario ?? 'fresh';
  const zeroForOne = body.zeroForOne ?? true;
  const amountSpecified = (body.amountSpecified ?? '1000000000000000000').trim();
  const poolIdInput = (body.poolId ?? '').trim();
  const poolIdHex: Hex =
    poolIdInput.startsWith('0x') && poolIdInput.length === 66
      ? (poolIdInput as Hex)
      : keccak256(stringToHex(poolIdInput || 'darwinpool-eth-usdc-v4'));

  // Resolve live agent from Indexer /v1/fleet to ensure zero hard-coded agent names or nodes
  let selectedAgent: FleetAgent | null = null;
  try {
    const fleetRes = await fetch(`${getIndexerBaseUrl()}/v1/fleet`, { cache: 'no-store' });
    if (fleetRes.ok) {
      const fleetData = (await fleetRes.json()) as { agents?: FleetAgent[] };
      const agents = fleetData.agents ?? [];
      if (body.agentName) {
        selectedAgent = agents.find((a) => a.ensName === body.agentName) ?? null;
      }
      if (!selectedAgent) {
        if (scenario === 'pruned') {
          selectedAgent = agents.find((a) => a.status === 'pruned') ?? agents[0] ?? null;
        } else {
          selectedAgent = agents.find((a) => a.status === 'alive') ?? agents[0] ?? null;
        }
      }
    }
  } catch {
    // Will handle gracefully below
  }

  const agentName = selectedAgent?.ensName ?? (body.agentName || '');
  const agentNode: Hex =
    selectedAgent?.node && selectedAgent.node.startsWith('0x') && selectedAgent.node.length === 66
      ? (selectedAgent.node as Hex)
      : agentName
        ? namehash(agentName)
        : ('0x0000000000000000000000000000000000000000000000000000000000000000' as Hex);

  const defaultFeeBps = 30;
  const liveAgentFeeBps =
    typeof body.customFeeBps === 'number' && body.customFeeBps > 0
      ? body.customFeeBps
      : selectedAgent?.genome?.baseFeeBps ?? defaultFeeBps;

  const expirySec = BigInt(Math.floor(Date.now() / 1000) + 120);
  const nonceHex = keccak256(stringToHex(`${agentName}:${scenario}:${Date.now()}`));

  let hookData: Hex = '0x';
  if (body.hookDataOverride && body.hookDataOverride.startsWith('0x')) {
    hookData = body.hookDataOverride as Hex;
  } else if (scenario !== 'no_hook_data') {
    // Encode DarwinFeeHook QuotePayload ABI struct: (bytes32 poolId, bytes32 agentNode, uint24 feeBps, uint64 expiry, bytes32 quoteId, bytes signature)
    const dummySig =
      '0x000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000011b' as Hex;
    hookData = encodeAbiParameters(
      parseAbiParameters(
        'bytes32 poolId, bytes32 agentNode, uint24 feeBps, uint64 expiry, bytes32 quoteId, bytes signature',
      ),
      [poolIdHex, agentNode, liveAgentFeeBps, expirySec, nonceHex, dummySig],
    );
  }

  const hookEnv =
    process.env.DARWIN_FEE_HOOK_ADDRESS ||
    process.env.NEXT_PUBLIC_DARWIN_FEE_HOOK_ADDRESS ||
    zeroAddress;
  const hookAddress: Address = isAddress(hookEnv) ? (hookEnv as Address) : zeroAddress;

  let amountBigInt = 1000000000000000000n;
  try {
    amountBigInt = BigInt(amountSpecified);
  } catch {
    amountBigInt = 1000000000000000000n;
  }

  const calldata = encodeFunctionData({
    abi: DARWIN_HOOK_ABI,
    functionName: 'beforeSwap',
    args: [
      zeroAddress,
      {
        currency0: zeroAddress,
        currency1: zeroAddress,
        fee: 0x800000, // DYNAMIC_FEE_FLAG
        tickSpacing: 60,
        hooks: hookAddress,
      },
      {
        zeroForOne,
        amountSpecified: amountBigInt,
        sqrtPriceLimitX96: 0n,
      },
      hookData,
    ],
  });

  let rpcSimulated = false;
  let rpcResult: string | undefined;
  const rpcUrl = process.env.SEPOLIA_RPC_URL || process.env.EVM_RPC_URL || '';

  if (rpcUrl && hookAddress !== zeroAddress) {
    try {
      const client = createPublicClient({
        chain: sepolia,
        transport: http(rpcUrl, { timeout: 6_000 }),
      });
      const callRes = await client.call({
        to: hookAddress,
        data: calldata,
      });
      rpcSimulated = true;
      rpcResult = callRes.data ?? '0x';
    } catch (rpcErr) {
      rpcSimulated = true;
      rpcResult = rpcErr instanceof Error ? rpcErr.message : String(rpcErr);
    }
  }

  let expectedEvent: HookSimulateResponse['expectedEvent'] = 'QuoteApplied';
  let appliedFeeBps = liveAgentFeeBps;
  let rebateAccruedWei = '0';
  let rejectionReason: string | null = null;

  if (scenario === 'no_hook_data') {
    expectedEvent = 'DefaultFallback';
    appliedFeeBps = defaultFeeBps;
    rebateAccruedWei = '0';
    rejectionReason = 'Empty hookData (0x) — DarwinFeeHook falls back to 30 bps default fee with zero agent rebate';
  } else if (scenario === 'pruned' || selectedAgent?.status === 'pruned') {
    expectedEvent = 'QuoteRejected';
    appliedFeeBps = defaultFeeBps;
    rebateAccruedWei = '0';
    rejectionReason =
      'AgentInactiveOrPruned: DarwinRegistry.isActiveAgent(agentNode) == false (EAC active signer role revoked on prune)';
  } else if (!selectedAgent) {
    expectedEvent = 'QuoteRejected';
    appliedFeeBps = defaultFeeBps;
    rebateAccruedWei = '0';
    rejectionReason = 'No live active agent resolved from Indexer /v1/fleet';
  } else {
    expectedEvent = 'QuoteApplied';
    appliedFeeBps = liveAgentFeeBps;
    // 10% of dynamic fee accrued as agent rebate in DarwinFeeHook
    const absAmount = amountBigInt < 0n ? -amountBigInt : amountBigInt;
    const totalFeeWei = (absAmount * BigInt(appliedFeeBps)) / 10_000n;
    const rebateWei = totalFeeWei / 10n;
    rebateAccruedWei = rebateWei.toString();
  }

  return NextResponse.json({
    scenario,
    poolId: poolIdHex,
    zeroForOne,
    amountSpecified: amountBigInt.toString(),
    agentName: agentName || 'UNRESOLVED_AGENT',
    agentNode,
    hookAddress,
    hookData,
    expectedEvent,
    appliedFeeBps,
    defaultFeeBps,
    rebateAccruedWei,
    rejectionReason,
    calldata,
    rpcSimulated,
    ...(rpcResult ? { rpcResult } : {}),
    txHash: null,
    etherscanUrl: hookAddress !== zeroAddress ? buildEtherscanTxUrl(hookAddress) : null,
    timestamp: new Date().toISOString(),
  });
}
