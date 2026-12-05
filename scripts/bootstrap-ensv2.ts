import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomBytes } from 'node:crypto';
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  namehash,
  parseAbi,
  toBytes,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { EnsFleetClient, ROLE_LIVE_SIGNER, signAccountConsent } from '../packages/ens/dist/index.js';
import { STARTING_GENOMES } from '../agents/genomes/dist/index.js';

const ENV_PATH = new URL('../.env.local', import.meta.url).pathname;
const env: Record<string, string | undefined> = parseEnv(readFileSync(ENV_PATH, 'utf8'));

const ETH_REGISTRY = '0x67b728a792e789a8978b30cf1b3b641f19354b43' as Address;
const ETH_REGISTRAR = '0xa4449a0dd2b83007553d9b1d28b583a46a805a30' as Address;
const MOCK_USDC = '0xd3322b29a7bdee707d1684676f149bf41aa3422f' as Address;
const FACTORY = '0x118bc31a50d559f7015a8da26d54b3b030cdb70f' as Address;
const USER_REGISTRY_IMPL = '0x840fa461059862ea466a711e8c98c8de732061c0' as Address;
const RESOLVER_IMPL = '0x7e4b2d59938930168024201752ee5503df402303' as Address;
const UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' as Address;
const ERC8004_REGISTRY = '0x8004A818BFB912233c491871b3d84c89A494BD9e' as Address;
const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n;
const YEAR = 31536000n;

const registryAbi = parseAbi([
  'function findOwner(string) view returns (address)',
  'function getSubregistry(string) view returns (address)',
  'function getResolver(string) view returns (address)',
]);
const registrarAbi = parseAbi([
  'function isAvailable(string) view returns (bool)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) view returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
]);
const usdcAbi = parseAbi([
  'function mint(address,uint256)',
  'function approve(address,uint256) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
]);
const factoryAbi = parseAbi([
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address proxy)',
]);
const userRegistryAbi = parseAbi([
  'function initialize(address rootAccount, uint256 roleBitmap)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function findTokenId(string) view returns (uint256)',
  'function findOwner(string) view returns (address)',
  'function grantRoles(uint256 anyId, uint256 roleBitmap, address account) returns (bool)',
  'function hasRoles(uint256 anyId, uint256 roleBitmap, address account) view returns (bool)',
]);
const resolverAbi = parseAbi([
  'function initialize(address admin, uint256 roleBitmap, bytes[] setters)',
  'function setAddr(bytes32 node, address addr_)',
  'function addr(bytes32 node) view returns (address)',
  'function text(bytes32 node, string key) view returns (string)',
  'function authorizeTextRoles(bytes toName, string key, address account, bool grant) returns (bool)',
]);
const universalAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes result, address resolver)',
]);
const fleetAbi = parseAbi([
  'function configureENS(address registry, address resolver, uint256 role)',
  'function isAgentQuoteEligible(bytes32 node, address signer) view returns (bool)',
]);
const addrAbi = parseAbi(['function addr(bytes32 node) view returns (address)']);

function need(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`missing ${name} in .env.local`);
  return v;
}
function first(...names: string[]): string {
  for (const n of names) if (env[n]) return env[n] as string;
  throw new Error(`missing one of ${names.join(', ')} in .env.local`);
}
const hex32 = (k: string): Hex => (k.startsWith('0x') ? k : `0x${k}`) as Hex;

function dnsEncode(name: string): Hex {
  const out: number[] = [];
  for (const part of name.split('.')) {
    const b = toBytes(part);
    out.push(b.length, ...b);
  }
  out.push(0);
  return toHex(new Uint8Array(out));
}

const deployer = privateKeyToAccount(hex32(need('SEPOLIA_DEPLOYER_PRIVATE_KEY')));
const transport = http(need('SEPOLIA_RPC_URL'));
const publicClient = createPublicClient({ chain: sepolia, transport });
const walletClient = createWalletClient({ account: deployer, chain: sepolia, transport });
const fleetController = getAddress(need('FLEET_CONTROLLER_ADDRESS'));
const hederaEvm = getAddress(need('HEDERA_TESTNET_EVM_ADDRESS'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(req: Record<string, unknown>): Promise<Hex> {
  const { request } = await publicClient.simulateContract({ account: deployer, ...req } as never);
  const hash = await walletClient.writeContract(request as never);
  const rc = await publicClient.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`tx reverted ${hash}`);
  return hash;
}

async function hasCode(a: string | undefined): Promise<boolean> {
  if (!a || a.toLowerCase() === UNIVERSAL_RESOLVER.toLowerCase()) return false;
  const c = await publicClient.getCode({ address: a as Address });
  return !!c && c !== '0x';
}

async function deployProxy(envKey: string, abi: unknown, impl: Address, initData: Hex): Promise<Address> {
  const existing = env[envKey];
  if (await hasCode(existing)) return getAddress(existing as string);
  void abi;
  const salt = BigInt(keccak256(toHex(`darwinpool:${envKey}:${deployer.address}`)));
  const { result, request } = await publicClient.simulateContract({
    account: deployer,
    address: FACTORY,
    abi: factoryAbi,
    functionName: 'deployProxy',
    args: [impl, salt, initData],
  });
  const hash = await walletClient.writeContract(request);
  await publicClient.waitForTransactionReceipt({ hash });
  return result;
}

const read = <T>(p: Promise<unknown>) => p as Promise<T>;

function persistEnv(updates: Record<string, string>) {
  let text = readFileSync(ENV_PATH, 'utf8');
  for (const [k, v] of Object.entries(updates)) {
    const re = new RegExp(`^${k}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.replace(/\n*$/, '\n')}${k}=${v}\n`;
    env[k] = v;
  }
  writeFileSync(ENV_PATH, text, { mode: 0o600 });
  chmodSync(ENV_PATH, 0o600);
}

async function main() {
  const registryInit = encodeFunctionData({
    abi: userRegistryAbi,
    functionName: 'initialize',
    args: [deployer.address, ALL_ROLES],
  });
  const resolverInit = encodeFunctionData({
    abi: resolverAbi,
    functionName: 'initialize',
    args: [deployer.address, ALL_ROLES, []],
  });
  console.error('[bootstrap] deploying proxies');
  const darwinpoolRegistry = await deployProxy('ENS_ROOT_SUBREGISTRY_ADDRESS', userRegistryAbi, USER_REGISTRY_IMPL, registryInit);
  persistEnv({ ENS_ROOT_SUBREGISTRY_ADDRESS: darwinpoolRegistry });
  console.error(`[bootstrap] root registry ${darwinpoolRegistry}`);
  const fleetRegistry = await deployProxy('ENS_FLEET_SUBREGISTRY_ADDRESS', userRegistryAbi, USER_REGISTRY_IMPL, registryInit);
  persistEnv({ ENS_FLEET_SUBREGISTRY_ADDRESS: fleetRegistry });
  console.error(`[bootstrap] fleet registry ${fleetRegistry}`);
  const fleetResolver = await deployProxy('ENS_RESOLVER_ADDRESS', resolverAbi, RESOLVER_IMPL, resolverInit);
  persistEnv({ ENS_RESOLVER_ADDRESS: fleetResolver });
  console.error(`[bootstrap] fleet resolver ${fleetResolver}`);

  // root label
  let label = 'darwinpool';
  const ownerOf = (l: string) =>
    read<Address>(publicClient.readContract({ address: ETH_REGISTRY, abi: registryAbi, functionName: 'findOwner', args: [l] }));
  const savedRoot = env.ENS_ROOT_DOMAIN?.replace(/\.eth$/, '');
  if (savedRoot) label = savedRoot;
  else if ((await ownerOf(label)).toLowerCase() !== deployer.address.toLowerCase()) {
    const avail = await read<boolean>(
      publicClient.readContract({ address: ETH_REGISTRAR, abi: registrarAbi, functionName: 'isAvailable', args: [label] }),
    );
    if (!avail) label = 'darwinpool-fleet';
  }
  if ((await ownerOf(label)).toLowerCase() !== deployer.address.toLowerCase()) {
    const avail = await read<boolean>(
      publicClient.readContract({ address: ETH_REGISTRAR, abi: registrarAbi, functionName: 'isAvailable', args: [label] }),
    );
    if (!avail) throw new Error(`root label ${label} is taken by someone else`);
    const [base, premium] = await read<readonly [bigint, bigint]>(
      publicClient.readContract({ address: ETH_REGISTRAR, abi: registrarAbi, functionName: 'getRegisterPrice', args: [label, YEAR, MOCK_USDC] }),
    );
    console.error(`[bootstrap] registering root label ${label}`);
    const cost = (base + premium) * 2n;
    const bal = await read<bigint>(
      publicClient.readContract({ address: MOCK_USDC, abi: usdcAbi, functionName: 'balanceOf', args: [deployer.address] }),
    );
    if (bal < cost) await send({ address: MOCK_USDC, abi: usdcAbi, functionName: 'mint', args: [deployer.address, cost] });
    await send({ address: MOCK_USDC, abi: usdcAbi, functionName: 'approve', args: [ETH_REGISTRAR, cost] });
    const secret = toHex(randomBytes(32));
    const commitment = await read<Hex>(
      publicClient.readContract({
        address: ETH_REGISTRAR,
        abi: registrarAbi,
        functionName: 'makeCommitment',
        args: [label, deployer.address, secret, darwinpoolRegistry, fleetResolver, YEAR, zeroHash],
      }),
    );
    await send({ address: ETH_REGISTRAR, abi: registrarAbi, functionName: 'commit', args: [commitment] });
    console.error('[bootstrap] committed; waiting for commitment age');
    const minAge = await read<bigint>(
      publicClient.readContract({ address: ETH_REGISTRAR, abi: registrarAbi, functionName: 'MIN_COMMITMENT_AGE' }),
    );
    await sleep((Number(minAge) + 5) * 1000);
    await send({
      address: ETH_REGISTRAR,
      abi: registrarAbi,
      functionName: 'register',
      args: [label, deployer.address, secret, darwinpoolRegistry, fleetResolver, YEAR, MOCK_USDC, zeroHash],
    });
    console.error(`[bootstrap] registered root ${label}.eth`);
  }
  const rootDomain = `${label}.eth`;
  const fleetDomain = `fleet.${rootDomain}`;
  const now = () => BigInt(Math.floor(Date.now() / 1000));

  // fleet subname
  const regOwner = (reg: Address, l: string) =>
    read<Address>(publicClient.readContract({ address: reg, abi: userRegistryAbi, functionName: 'findOwner', args: [l] }));
  console.error(`[bootstrap] ensuring fleet subname ${fleetDomain}`);
  if ((await regOwner(darwinpoolRegistry, 'fleet')) === zeroAddress) {
    await send({
      address: darwinpoolRegistry,
      abi: userRegistryAbi,
      functionName: 'register',
      args: ['fleet', deployer.address, fleetRegistry, fleetResolver, ALL_ROLES, now() + YEAR],
    });
  }

  const setAddr = async (name: string, a: Address) => {
    const node = namehash(name);
    const cur = await read<Address>(
      publicClient.readContract({ address: fleetResolver, abi: resolverAbi, functionName: 'addr', args: [node] }),
    ).catch(() => zeroAddress as Address);
    if (cur.toLowerCase() === a.toLowerCase()) return;
    await send({ address: fleetResolver, abi: resolverAbi, functionName: 'setAddr', args: [node, a] });
  };
  await setAddr(rootDomain, deployer.address);
  await setAddr(fleetDomain, fleetController);

  const fleetClient = new EnsFleetClient(publicClient as never, walletClient as never, {
    registry: fleetRegistry,
    resolver: fleetResolver,
    fleetController,
    signerRole: ROLE_LIVE_SIGNER,
    suffix: fleetDomain,
  } as never);

  const genomes = STARTING_GENOMES as unknown as Record<string, unknown> | unknown[];
  const genomeFor = (id: string): unknown =>
    Array.isArray(genomes)
      ? genomes.find((g: any) => g?.id === id || g?.name === id || g?.agentId === id)
      : (genomes as Record<string, unknown>)[id];

  const agents = [
    ['MOMENTUM_01', 'momentum-01'],
    ['MEANREV_02', 'meanrev-02'],
    ['NAIVE_03', 'naive-03'],
  ] as const;
  const resolved: { name: string; node: Hex; signer: Address }[] = [];

  for (const [id, agentLabel] of agents) {
    const ensName = `${agentLabel}.${fleetDomain}`;
    console.error(`[bootstrap] agent ${ensName}`);
    const node = namehash(ensName);
    const signerKey = hex32(first(`${id}_SEPOLIA_SIGNER_PRIVATE_KEY`, `${id}_SIGNER_PRIVATE_KEY`, `${id}_SEPOLIA_PRIVATE_KEY`));
    const hederaKey = hex32(first(`${id}_HEDERA_PRIVATE_KEY`, `${id}_HEDERA_EVM_PRIVATE_KEY`, `${id}_HEDERA_TESTNET_PRIVATE_KEY`));
    const signer = privateKeyToAccount(signerKey);
    const hederaAcct = privateKeyToAccount(hederaKey);
    resolved.push({ name: ensName, node, signer: signer.address });

    if ((await regOwner(fleetRegistry, agentLabel)) === zeroAddress) {
      await send({
        address: fleetRegistry,
        abi: userRegistryAbi,
        functionName: 'register',
        args: [agentLabel, deployer.address, zeroAddress, fleetResolver, ALL_ROLES, now() + YEAR],
      });
    }
    const tokenId = await read<bigint>(
      publicClient.readContract({ address: fleetRegistry, abi: userRegistryAbi, functionName: 'findTokenId', args: [agentLabel] }),
    );
    const has = await read<boolean>(
      publicClient.readContract({
        address: fleetRegistry,
        abi: userRegistryAbi,
        functionName: 'hasRoles',
        args: [tokenId, ROLE_LIVE_SIGNER, signer.address],
      }),
    ).catch(() => false);
    if (!has) {
      await send({
        address: fleetRegistry,
        abi: userRegistryAbi,
        functionName: 'grantRoles',
        args: [tokenId, ROLE_LIVE_SIGNER, signer.address],
      });
    }
    for (const key of ['agent-endpoint[x402]', 'darwinpool.quote', 'darwinpool.pricing']) {
      await send({
        address: fleetResolver,
        abi: resolverAbi,
        functionName: 'authorizeTextRoles',
        args: [dnsEncode(ensName), key, signer.address, true],
      });
    }
    await setAddr(ensName, signer.address);

    const expiresAt = now() + YEAR;
    const hederaConsent = { node, accountChainId: 296n, account: hederaAcct.address, expiresAt };
    const sepoliaConsent = { node, accountChainId: 11155111n, account: signer.address, expiresAt };
    const accounts = [
      { consent: hederaConsent, signature: await signAccountConsent(hederaConsent, 11155111, hederaAcct) },
      { consent: sepoliaConsent, signature: await signAccountConsent(sepoliaConsent, 11155111, signer) },
    ];

    const genome: any = genomeFor(agentLabel) ?? {};
    const genomeHash = typeof genome === 'object' && genome ? keccak256(toHex(JSON.stringify(genome))) : zeroHash;
    const topic = env.HCS_PNL_LEDGER_TOPIC_ID ?? env[`${id}_HCS_TOPIC_ID`] ?? env.HCS_TOPIC_ID ?? '0.0.11739004';
    const genomeUrl = `https://raw.githubusercontent.com/justwasif/darwinpool/main/agents/genomes/src/genomes.ts#${agentLabel}`;
    await fleetClient.setAgentRecords(ensName, {
      registration: {
        chainId: 296n,
        registry: ERC8004_REGISTRY,
        agentId: BigInt(first(`${id}_AGENT_ID`, `${id}_ERC8004_AGENT_ID`)),
        owner: hederaEvm,
        uri: genomeUrl,
      },
      endpoints: {
        mcp: env[`${id}_MCP_URL`] ?? env[`${id}_MCP_ENDPOINT`] ?? 'https://darwinpool.vercel.app/api/mcp',
        a2a: env[`${id}_A2A_URL`] ?? env[`${id}_A2A_ENDPOINT`] ?? 'https://darwinpool.vercel.app/.well-known/agent-card.json',
        x402:
          env[`${id}_X402_URL`] ??
          env[`${id}_X402_ENDPOINT`] ??
          `https://darwinpool.vercel.app/api/x402/v1/quote?agent=${agentLabel}`,
        context:
          env[`${id}_CONTEXT_URL`] ??
          env[`${id}_CONTEXT_ENDPOINT`] ??
          `https://raw.githubusercontent.com/justwasif/darwinpool/main/agents/genomes/src/genomes.ts#${agentLabel}`,
        uaid: first(`${id}_HCS14_UAID`, `${id}_UAID`),
      },
      accounts,
      payments: [{ chainId: 296n, address: '0x0000000000000000000000000000000000068cda' }, { chainId: 11155111n }],
      darwin: {
        status: 'alive',
        generation: 0,
        parent: fleetDomain,
        genome: { hash: genomeHash, url: genomeUrl },
        pnl: { netMargin: '0', hcsUrl: `https://hashscan.io/testnet/topic/${topic}` },
      },
    } as never);
  }

  const adapterArtifact = JSON.parse(
    readFileSync(new URL('../contracts/out/ENSv2FleetRoleAdapter.sol/ENSv2FleetRoleAdapter.json', import.meta.url), 'utf8'),
  ) as { abi: unknown; bytecode: { object: string } };
  let roleAdapter: Address;
  if (await hasCode(env.ENS_ROLE_ADAPTER_ADDRESS)) {
    roleAdapter = getAddress(env.ENS_ROLE_ADAPTER_ADDRESS as string);
  } else {
    console.error('[bootstrap] deploying ENSv2FleetRoleAdapter');
    const deployHash = await walletClient.deployContract({
      abi: adapterArtifact.abi as never,
      bytecode: adapterArtifact.bytecode.object as Hex,
      args: [fleetRegistry, namehash(fleetDomain)] as never,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`adapter deploy failed ${deployHash}`);
    roleAdapter = getAddress(receipt.contractAddress);
    persistEnv({ ENS_ROLE_ADAPTER_ADDRESS: roleAdapter });
  }
  console.error(`[bootstrap] role adapter ${roleAdapter}`);
  for (const [, agentLabel] of agents) {
    const node = namehash(`${agentLabel}.${fleetDomain}`);
    const bound = await read<string>(
      publicClient.readContract({
        address: roleAdapter,
        abi: adapterArtifact.abi as never,
        functionName: 'labelOf',
        args: [node] as never,
      }),
    );
    if (!bound) {
      await send({
        address: roleAdapter,
        abi: adapterArtifact.abi,
        functionName: 'bindLabel',
        args: [agentLabel],
      });
    }
  }

  console.error('[bootstrap] configureENS');
  await send({
    address: fleetController,
    abi: fleetAbi,
    functionName: 'configureENS',
    args: [roleAdapter, fleetResolver, ROLE_LIVE_SIGNER],
  });

  console.error('[bootstrap] verifying');
  for (const a of resolved) {
    const ok = await read<boolean>(
      publicClient.readContract({ address: fleetController, abi: fleetAbi, functionName: 'isAgentQuoteEligible', args: [a.node, a.signer] }),
    );
    if (!ok) throw new Error(`isAgentQuoteEligible false for ${a.name}`);
  }
  const checks: [string, Address][] = [
    [rootDomain, deployer.address],
    [fleetDomain, fleetController],
    ...resolved.map((a) => [a.name, a.signer] as [string, Address]),
  ];
  for (const [name, expected] of checks) {
    const [result] = await read<readonly [Hex, Address]>(
      publicClient.readContract({
        address: UNIVERSAL_RESOLVER,
        abi: universalAbi,
        functionName: 'resolve',
        args: [dnsEncode(name), encodeFunctionData({ abi: addrAbi, functionName: 'addr', args: [namehash(name)] })],
      }),
    );
    const got = getAddress(`0x${result.slice(-40)}`);
    if (got !== getAddress(expected)) throw new Error(`resolve(${name}) = ${got}, expected ${expected}`);
  }

  // persist public values
  const updates: Record<string, string> = {
    ENS_ROOT_SUBREGISTRY_ADDRESS: darwinpoolRegistry,
    ENS_FLEET_SUBREGISTRY_ADDRESS: fleetRegistry,
    ENS_RESOLVER_ADDRESS: fleetResolver,
    ENS_ROLE_ADAPTER_ADDRESS: roleAdapter,
    ENS_ROOT_DOMAIN: rootDomain,
    ENS_FLEET_DOMAIN: fleetDomain,
  };
  persistEnv({ ENS_ROLE_ADAPTER_ADDRESS: roleAdapter, ENS_ROOT_DOMAIN: rootDomain, ENS_FLEET_DOMAIN: fleetDomain });

  console.log(
    JSON.stringify(
      { ...updates, agents: resolved.map((a) => ({ name: a.name, signer: a.signer, eligible: true })), verified: true },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
