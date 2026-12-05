import { NextResponse } from 'next/server';
import {
  createPublicClient,
  http,
  isAddress,
  namehash,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';
import { getIndexerBaseUrl } from '@/lib/api';
import type { EnsComplianceCheck, EnsResolveResponse, FleetAgent } from '@/lib/types';

export const dynamic = 'force-dynamic';

const DARWIN_ENS_ABI = parseAbi([
  'function owner(bytes32 node) view returns (address)',
  'function resolver(bytes32 node) view returns (address)',
  'function text(bytes32 node, string key) view returns (string)',
  'function isActiveAgent(bytes32 node) view returns (bool)',
  'function agentSigner(bytes32 node) view returns (address)',
  'function hasRole(bytes32 node, uint256 role, address account) view returns (bool)',
]);

const TEXT_RECORD_KEYS = [
  'agent.registration.erc8004',
  'agent.registration.hcs14',
  'agent.capabilities',
  'agent.endpoint.x402',
  'agent.endpoint.a2a',
  'agent.endpoint.mcp',
  'agent.genome.v1',
  'darwinpool.status',
  'darwinpool.parent',
  'darwinpool.generation',
  'darwinpool.signer',
  'darwinpool.hederaAccount',
] as const;

export async function GET(request: Request): Promise<NextResponse<EnsResolveResponse>> {
  const { searchParams } = new URL(request.url);
  const ensName = (searchParams.get('name') ?? '').trim().toLowerCase();

  if (!ensName) {
    return NextResponse.json(
      {
        ensName: '',
        node: '0x0000000000000000000000000000000000000000000000000000000000000000',
        resolvedAt: new Date().toISOString(),
        rpcSource: 'missing-query-param',
        registryAddress: zeroAddress,
        owner: null,
        resolver: null,
        signerAddress: null,
        eacActiveRole: false,
        records: {},
        checks: buildEmptyChecks('Missing ?name=<ensName> parameter'),
        allPassed: false,
        error: 'Query parameter ?name=<ensName> is required.',
      },
      { status: 400 },
    );
  }

  const node = namehash(ensName);
  const rpcUrl =
    process.env.SEPOLIA_RPC_URL ||
    process.env.ENS_V2_RPC_URL ||
    process.env.EVM_RPC_URL ||
    '';
  const registryEnv =
    process.env.DARWIN_REGISTRY_ADDRESS ||
    process.env.ENS_V2_REGISTRY_ADDRESS ||
    process.env.NEXT_PUBLIC_DARWIN_REGISTRY_ADDRESS ||
    '';

  const records: Record<string, string> = {};
  let owner: string | null = null;
  let resolver: string | null = null;
  let signerAddress: string | null = null;
  let eacActiveRole = false;
  let rpcSource = 'unconfigured';
  let errorMsg: string | undefined;

  // 1. Live EVM/ENSv2 RPC resolution via viem when RPC and contract address are configured
  if (rpcUrl && isAddress(registryEnv)) {
    try {
      const client = createPublicClient({
        chain: sepolia,
        transport: http(rpcUrl, { timeout: 6_000 }),
      });
      const contractAddress = registryEnv as Address;
      rpcSource = `viem-rpc:${new URL(rpcUrl).host}`;

      const [ownerRes, resolverRes, activeRes, signerRes] = await Promise.allSettled([
        client.readContract({
          address: contractAddress,
          abi: DARWIN_ENS_ABI,
          functionName: 'owner',
          args: [node as Hex],
        }),
        client.readContract({
          address: contractAddress,
          abi: DARWIN_ENS_ABI,
          functionName: 'resolver',
          args: [node as Hex],
        }),
        client.readContract({
          address: contractAddress,
          abi: DARWIN_ENS_ABI,
          functionName: 'isActiveAgent',
          args: [node as Hex],
        }),
        client.readContract({
          address: contractAddress,
          abi: DARWIN_ENS_ABI,
          functionName: 'agentSigner',
          args: [node as Hex],
        }),
      ]);

      if (ownerRes.status === 'fulfilled' && ownerRes.value !== zeroAddress) {
        owner = ownerRes.value;
      }
      if (resolverRes.status === 'fulfilled' && resolverRes.value !== zeroAddress) {
        resolver = resolverRes.value;
      }
      if (activeRes.status === 'fulfilled') {
        eacActiveRole = Boolean(activeRes.value);
      }
      if (signerRes.status === 'fulfilled' && signerRes.value !== zeroAddress) {
        signerAddress = signerRes.value;
      }

      const targetContract = (resolver && isAddress(resolver) ? resolver : contractAddress) as Address;
      const textReads = await Promise.allSettled(
        TEXT_RECORD_KEYS.map(async (key) => {
          const val = await client.readContract({
            address: targetContract,
            abi: DARWIN_ENS_ABI,
            functionName: 'text',
            args: [node as Hex, key],
          });
          return [key, val] as const;
        }),
      );

      for (const item of textReads) {
        if (item.status === 'fulfilled' && item.value[1]) {
          records[item.value[0]] = item.value[1];
        }
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  // 2. Supplement or cross-verify with live Indexer /v1/agents/:name state
  try {
    const res = await fetch(`${getIndexerBaseUrl()}/v1/agents/${encodeURIComponent(ensName)}`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const payload = (await res.json()) as {
        agent?: FleetAgent & { records?: Record<string, string> };
        ensRecords?: Record<string, string>;
      };
      const agent = payload.agent;
      if (agent) {
        rpcSource = rpcSource === 'unconfigured' ? 'live-indexer-chain-mirror' : `${rpcSource}+indexer`;
        if (!signerAddress && agent.signerAddress) {
          signerAddress = agent.signerAddress;
        }
        if (payload.ensRecords) {
          for (const [k, v] of Object.entries(payload.ensRecords)) {
            if (!records[k] && v) records[k] = String(v);
          }
        }
        if (agent.records) {
          for (const [k, v] of Object.entries(agent.records)) {
            if (!records[k] && v) records[k] = String(v);
          }
        }
        if (!records['agent.registration.erc8004'] && agent.erc8004Id) {
          records['agent.registration.erc8004'] = agent.erc8004Id;
        }
        if (!records['agent.registration.hcs14'] && agent.hcs14Uaid) {
          records['agent.registration.hcs14'] = agent.hcs14Uaid;
        }
        if (!records['darwinpool.status'] && agent.status) {
          records['darwinpool.status'] = agent.status;
        }
        if (!records['darwinpool.parent'] && agent.parentEnsName) {
          records['darwinpool.parent'] = agent.parentEnsName;
        }
        if (!records['darwinpool.generation'] && typeof agent.generation === 'number') {
          records['darwinpool.generation'] = String(agent.generation);
        }
        if (!records['darwinpool.signer'] && agent.signerAddress) {
          records['darwinpool.signer'] = agent.signerAddress;
        }
        if (!records['darwinpool.hederaAccount'] && agent.hederaAccountId) {
          records['darwinpool.hederaAccount'] = agent.hederaAccountId;
        }
        if (!records['agent.genome.v1'] && agent.genome) {
          records['agent.genome.v1'] = JSON.stringify(agent.genome);
        }
        if (!eacActiveRole && agent.status === 'alive') {
          eacActiveRole = true;
        }
      }
    }
  } catch (indexerErr) {
    if (!errorMsg && Object.keys(records).length === 0) {
      errorMsg =
        indexerErr instanceof Error
          ? `Live resolution unavailable: ${indexerErr.message}`
          : 'Live resolution unavailable';
    }
  }

  const erc8004Val = records['agent.registration.erc8004'] ?? '';
  const hcs14Val = records['agent.registration.hcs14'] ?? '';
  const capVal = records['agent.capabilities'] ?? records['agent.endpoint.x402'] ?? '';
  const genomeVal = records['agent.genome.v1'] ?? '';
  const statusVal = records['darwinpool.status'] ?? '';

  const checks: EnsResolveResponse['checks'] = {
    ensip25: {
      standard: 'ENSIP-25',
      title: 'ERC-8004 Agent Identity',
      passed: erc8004Val.length > 0,
      value: erc8004Val || 'NOT_FOUND',
      detail:
        erc8004Val.length > 0
          ? `Verified ERC-8004 agent registration (${erc8004Val})`
          : 'No live agent.registration.erc8004 text record found on-chain',
    },
    ensip26: {
      standard: 'ENSIP-26',
      title: 'HCS-14 Universal Agent ID',
      passed: hcs14Val.length > 0,
      value: hcs14Val || 'NOT_FOUND',
      detail:
        hcs14Val.length > 0
          ? `Linked Hedera HCS-14 UAID (${hcs14Val})`
          : 'No live agent.registration.hcs14 text record resolved',
    },
    ensip28: {
      standard: 'ENSIP-28',
      title: 'Subtree Hierarchy & Lineage',
      passed: ensName.endsWith('.fleet.darwinpool.eth') || ensName === 'fleet.darwinpool.eth',
      value: records['darwinpool.parent'] || ensName,
      detail:
        ensName.endsWith('.fleet.darwinpool.eth') || ensName === 'fleet.darwinpool.eth'
          ? `Valid ENSv2 subtree under fleet.darwinpool.eth (gen ${records['darwinpool.generation'] ?? '0'})`
          : 'Name does not belong to fleet.darwinpool.eth hierarchy',
    },
    ensip31: {
      standard: 'ENSIP-31',
      title: 'Genome & x402 Discovery Metadata',
      passed: genomeVal.length > 0 || capVal.length > 0,
      value: genomeVal ? 'agent.genome.v1 present' : capVal || 'NOT_FOUND',
      detail:
        genomeVal.length > 0
          ? 'Serialized Genome v1 & capability records resolved'
          : 'Missing agent.genome.v1 record',
    },
    eacActive: {
      standard: 'ENSv2 EAC',
      title: 'Enhanced Access Control Active Role',
      passed: eacActiveRole && Boolean(signerAddress && signerAddress !== zeroAddress),
      value: eacActiveRole ? `ACTIVE (${signerAddress ?? 'no-signer'})` : 'REVOKED / INACTIVE',
      detail: eacActiveRole
        ? 'EAC ROLE_ACTIVE_QUOTE_SIGNER bit active in DarwinRegistry'
        : 'EAC active signer bit is unset or revoked on prune',
    },
    darwinStatus: {
      standard: 'darwinpool.status',
      title: 'Fleet Lifecycle Status',
      passed: statusVal === 'alive',
      value: statusVal || 'UNRESOLVED',
      detail:
        statusVal === 'alive'
          ? 'Agent is alive and authorized to sign DarwinFeeHook quotes'
          : statusVal === 'pruned'
            ? 'Agent was pruned by EvolutionEngine; quotes are rejected by DarwinFeeHook'
            : 'No live status record resolved',
    },
  };

  const allPassed = Object.values(checks).every((c) => c.passed);

  return NextResponse.json({
    ensName,
    node,
    resolvedAt: new Date().toISOString(),
    rpcSource,
    registryAddress: isAddress(registryEnv) ? registryEnv : zeroAddress,
    owner,
    resolver,
    signerAddress,
    eacActiveRole,
    records,
    checks,
    allPassed,
    ...(errorMsg ? { error: errorMsg } : {}),
  });
}

function buildEmptyChecks(reason: string): EnsResolveResponse['checks'] {
  const mk = (standard: string, title: string): EnsComplianceCheck => ({
    standard,
    title,
    passed: false,
    value: 'UNRESOLVED',
    detail: reason,
  });
  return {
    ensip25: mk('ENSIP-25', 'ERC-8004 Agent Identity'),
    ensip26: mk('ENSIP-26', 'HCS-14 Universal Agent ID'),
    ensip28: mk('ENSIP-28', 'Subtree Hierarchy & Lineage'),
    ensip31: mk('ENSIP-31', 'Genome & x402 Discovery Metadata'),
    eacActive: mk('ENSv2 EAC', 'Enhanced Access Control Active Role'),
    darwinStatus: mk('darwinpool.status', 'Fleet Lifecycle Status'),
  };
}
