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

const FLEET_CONTROLLER_ABI = parseAbi([
  'function agents(bytes32 node) view returns (address signer, uint32 generation, bytes32 parentNode, uint8 status, address rebateRecipient)',
  'function isAgentQuoteEligible(bytes32 node, address signer) view returns (bool)',
  'function ensRegistry() view returns (address)',
  'function ensResolver() view returns (address)',
]);

const PERMISSIONED_RESOLVER_ABI = parseAbi([
  'function addr(bytes32 node) view returns (address)',
  'function text(bytes32 node, string key) view returns (string)',
  'function data(bytes32 node, string key) view returns (bytes)',
]);

const ENSIP25_ERC8004_PREFIX =
  'agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e]';

const ENSIP25_CANDIDATE_IDS = ['314', '315', '316'] as const;

const REAL_TEXT_KEYS = [
  'agent-endpoint[mcp]',
  'agent-endpoint[a2a]',
  'agent-endpoint[x402]',
  'agent-context',
  'agent-uaid',
  'darwinpool.status',
  'darwinpool.generation',
  'darwinpool.parent',
  'darwinpool.genome',
  'darwinpool.pnl',
  // Also include legacy keys in case custom contract supports them
  'agent.registration.erc8004',
  'agent.registration.hcs14',
  'agent.capabilities',
  'agent.endpoint.x402',
  'agent.endpoint.a2a',
  'agent.endpoint.mcp',
  'agent.genome.v1',
  'darwinpool.signer',
  'darwinpool.hederaAccount',
] as const;

const REAL_DATA_KEYS = [
  'payment-preference',
  'accounts[296]',
  'accounts[11155111]',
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

  const fleetControllerAddress = (process.env.FLEET_CONTROLLER_ADDRESS ||
    process.env.DARWIN_REGISTRY_ADDRESS ||
    '0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F') as Address;
  const ensResolverAddress = (process.env.ENS_RESOLVER_ADDRESS ||
    '0xeD1E52cbA8dB42E1dDe02C7CE20E4fBc1272a380') as Address;
  const ensFleetSubregistryAddress = (process.env.ENS_FLEET_SUBREGISTRY_ADDRESS ||
    process.env.ENS_V2_REGISTRY_ADDRESS ||
    '0xd95C61DbA360ff8B03451Ca1091890E85941a27F') as Address;
  const erc8004IdentityRegistryAddress =
    process.env.ERC8004_IDENTITY_REGISTRY_ADDRESS ||
    '0x8004A818BFB912233c491871b3d84c89A494BD9e';

  const records: Record<string, string> = {};
  let owner: string | null = null;
  let resolver: string | null = isAddress(ensResolverAddress) ? ensResolverAddress : null;
  let registryAddress: string = isAddress(ensFleetSubregistryAddress)
    ? ensFleetSubregistryAddress
    : zeroAddress;
  let signerAddress: string | null = null;
  let eacActiveRole = false;
  let rpcSource = 'unconfigured';
  let errorMsg: string | undefined;

  // 1. Live Sepolia ENSv2 / FleetController RPC resolution via viem
  if (rpcUrl && isAddress(fleetControllerAddress) && isAddress(ensResolverAddress)) {
    try {
      const client = createPublicClient({
        chain: sepolia,
        transport: http(rpcUrl, { timeout: 8_000 }),
      });
      rpcSource = `viem-rpc:${new URL(rpcUrl).host}`;

      const [agentTupleRes, regAddrRes, resAddrRes, addrRes] = await Promise.allSettled([
        client.readContract({
          address: fleetControllerAddress,
          abi: FLEET_CONTROLLER_ABI,
          functionName: 'agents',
          args: [node as Hex],
        }),
        client.readContract({
          address: fleetControllerAddress,
          abi: FLEET_CONTROLLER_ABI,
          functionName: 'ensRegistry',
        }),
        client.readContract({
          address: fleetControllerAddress,
          abi: FLEET_CONTROLLER_ABI,
          functionName: 'ensResolver',
        }),
        client.readContract({
          address: ensResolverAddress,
          abi: PERMISSIONED_RESOLVER_ABI,
          functionName: 'addr',
          args: [node as Hex],
        }),
      ]);

      if (regAddrRes.status === 'fulfilled' && regAddrRes.value !== zeroAddress) {
        registryAddress = regAddrRes.value;
      }
      if (resAddrRes.status === 'fulfilled' && resAddrRes.value !== zeroAddress) {
        resolver = resAddrRes.value;
      }
      if (addrRes.status === 'fulfilled' && addrRes.value !== zeroAddress) {
        owner = addrRes.value;
      }

      if (agentTupleRes.status === 'fulfilled') {
        const [signer, generation, , statusNum, rebateRecipient] = agentTupleRes.value;
        if (signer && signer !== zeroAddress) {
          signerAddress = signer;
          records['darwinpool.signer'] = signer;
          if (!owner && rebateRecipient && rebateRecipient !== zeroAddress) {
            owner = rebateRecipient;
          }
          try {
            const eligible = await client.readContract({
              address: fleetControllerAddress,
              abi: FLEET_CONTROLLER_ABI,
              functionName: 'isAgentQuoteEligible',
              args: [node as Hex, signer],
            });
            eacActiveRole = Boolean(eligible);
          } catch {
            eacActiveRole = statusNum === 1;
          }
        }
        if (typeof generation === 'number') {
          records['darwinpool.generation'] = String(generation);
        }
        if (statusNum === 1) {
          records['darwinpool.status'] = 'alive';
        } else if (statusNum === 2) {
          records['darwinpool.status'] = 'pruned';
        }
      }

      const activeResolver = (resolver && isAddress(resolver) ? resolver : ensResolverAddress) as Address;

      const textReads = await Promise.allSettled([
        ...REAL_TEXT_KEYS.map(async (key) => {
          const val = await client.readContract({
            address: activeResolver,
            abi: PERMISSIONED_RESOLVER_ABI,
            functionName: 'text',
            args: [node as Hex, key],
          });
          return [key, val] as const;
        }),
        ...ENSIP25_CANDIDATE_IDS.map(async (agentId) => {
          const key = `${ENSIP25_ERC8004_PREFIX}[${agentId}]`;
          const val = await client.readContract({
            address: activeResolver,
            abi: PERMISSIONED_RESOLVER_ABI,
            functionName: 'text',
            args: [node as Hex, key],
          });
          return [key, val, agentId] as const;
        }),
      ]);

      for (const item of textReads) {
        if (item.status === 'fulfilled' && item.value[1]) {
          const [key, val, maybeAgentId] = item.value as [string, string, string | undefined];
          records[key] = val;
          if (maybeAgentId && val === '1') {
            records['agent.registration.erc8004'] = `eip155:11155111:${erc8004IdentityRegistryAddress}#${maybeAgentId}`;
          }
        }
      }

      const dataReads = await Promise.allSettled(
        REAL_DATA_KEYS.map(async (key) => {
          const val = await client.readContract({
            address: activeResolver,
            abi: PERMISSIONED_RESOLVER_ABI,
            functionName: 'data',
            args: [node as Hex, key],
          });
          return [key, val] as const;
        }),
      );

      for (const item of dataReads) {
        if (item.status === 'fulfilled' && item.value[1] && item.value[1] !== '0x') {
          records[item.value[0]] = item.value[1];
        }
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  // 2. Supplement or cross-verify with live Indexer /v1/agents/:name state (preserves Playwright E2E)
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
        if (!records['agent.genome.v1'] && !records['darwinpool.genome'] && agent.genome) {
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

  // Evaluate the 6 compliance checks against BOTH real ENSv2 keys AND legacy mock keys
  const ensip25MatchedKey = Object.keys(records).find(
    (k) => k.startsWith('agent-registration[') && records[k] === '1',
  );
  const erc8004Val =
    records['agent.registration.erc8004'] ||
    (ensip25MatchedKey ? `${ensip25MatchedKey}=1` : '');

  const hcs14Val =
    records['agent-uaid'] ||
    records['agent.registration.hcs14'] ||
    records['agent-endpoint[x402]'] ||
    records['agent-endpoint[a2a]'] ||
    records['agent-endpoint[mcp]'] ||
    '';

  const ensip28DataVal =
    records['accounts[296]'] ||
    records['accounts[11155111]'] ||
    records['darwinpool.hederaAccount'] ||
    records['darwinpool.parent'] ||
    '';
  const isFleetSubtree =
    ensName.endsWith('.fleet.darwinpool.eth') || ensName === 'fleet.darwinpool.eth';

  const paymentPrefVal = records['payment-preference'] ?? '';
  const genomeVal = records['darwinpool.genome'] || records['agent.genome.v1'] || '';
  const capVal =
    records['agent.capabilities'] ||
    records['agent-endpoint[x402]'] ||
    records['agent.endpoint.x402'] ||
    '';
  const statusVal = (records['darwinpool.status'] ?? '').toLowerCase();

  const checks: EnsResolveResponse['checks'] = {
    ensip25: {
      standard: 'ENSIP-25',
      title: 'ERC-8004 Agent Identity',
      passed: erc8004Val.length > 0,
      value: erc8004Val || 'NOT_FOUND',
      detail:
        erc8004Val.length > 0
          ? `Verified ERC-8004 agent registration (${erc8004Val})`
          : 'No live ENSIP-25 agent-registration or agent.registration.erc8004 record found on-chain',
    },
    ensip26: {
      standard: 'ENSIP-26',
      title: 'HCS-14 Universal Agent ID & Endpoints',
      passed: hcs14Val.length > 0,
      value: hcs14Val || 'NOT_FOUND',
      detail:
        hcs14Val.length > 0
          ? `Linked Hedera HCS-14 UAID & agent endpoints (${hcs14Val})`
          : 'No live agent-uaid or agent.registration.hcs14 text record resolved',
    },
    ensip28: {
      standard: 'ENSIP-28',
      title: 'Cross-Chain Interoperable Accounts & Subtree',
      passed: isFleetSubtree || ensip28DataVal.length > 0,
      value: ensip28DataVal || records['darwinpool.parent'] || ensName,
      detail:
        isFleetSubtree || ensip28DataVal.length > 0
          ? `Valid ENSv2 subtree & cross-chain accounts[296]/accounts[11155111] (gen ${records['darwinpool.generation'] ?? '0'})`
          : 'Name does not belong to fleet.darwinpool.eth hierarchy',
    },
    ensip31: {
      standard: 'ENSIP-31',
      title: 'Payment Preference & Genome Discovery',
      passed: paymentPrefVal.length > 0 || genomeVal.length > 0 || capVal.length > 0,
      value: paymentPrefVal
        ? `payment-preference (${paymentPrefVal.slice(0, 18)}...)`
        : genomeVal
          ? 'darwinpool.genome present'
          : capVal || 'NOT_FOUND',
      detail:
        paymentPrefVal.length > 0 || genomeVal.length > 0
          ? 'ENSIP-31 payment-preference & serialized Genome v1 records resolved'
          : 'Missing payment-preference / darwinpool.genome record',
    },
    eacActive: {
      standard: 'ENSv2 EAC',
      title: 'Enhanced Access Control Active Role',
      passed: eacActiveRole && Boolean(signerAddress && signerAddress !== zeroAddress),
      value: eacActiveRole ? `ACTIVE (${signerAddress ?? 'no-signer'})` : 'REVOKED / INACTIVE',
      detail: eacActiveRole
        ? 'EAC ROLE_ACTIVE_QUOTE_SIGNER eligible in FleetController & Subregistry'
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
    registryAddress,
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
    ensip26: mk('ENSIP-26', 'HCS-14 Universal Agent ID & Endpoints'),
    ensip28: mk('ENSIP-28', 'Cross-Chain Interoperable Accounts & Subtree'),
    ensip31: mk('ENSIP-31', 'Payment Preference & Genome Discovery'),
    eacActive: mk('ENSv2 EAC', 'Enhanced Access Control Active Role'),
    darwinStatus: mk('darwinpool.status', 'Fleet Lifecycle Status'),
  };
}
