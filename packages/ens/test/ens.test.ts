import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicClient, createWalletClient, custom, decodeAbiParameters, decodeFunctionData, encodeAbiParameters, getAddress, namehash, zeroAddress, zeroHash, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet, sepolia, hederaTestnet } from 'viem/chains';
import { accountListKey, accountProofKey, adminRoles, decodeAccountProof, decodeInteroperableAddress, decodeOwnedAccounts, decodePaymentPreferences, darwinPaymentPreferences, EacClient, eacAbi, encodeAccountProof, encodeAgentEndpoints, encodeInteroperableAddress, encodeOwnedAccounts, encodePaymentPreferences, EnsFleetClient, EnsMirrorRelayer, MAX_CONSENT_WINDOW, registrationKey, resolverAbi, resolverResource, ROLE_CHILD_DELEGATION_ADMIN, ROLE_LIVE_SIGNER, ROLE_SET_DATA, ROLE_SET_TEXT, signAccountConsent, validateRoles, verifyAccountConsent, verifyAgentEndpoints, verifyAgentRegistration, type AccountConsent, type AgentRecordInput } from '../src/index.js';

const account = privateKeyToAccount(`0x${'01'.repeat(32)}`);
const other = privateKeyToAccount(`0x${'02'.repeat(32)}`);
const registry = '0x1111111111111111111111111111111111111111' as const;
const resolver = '0x2222222222222222222222222222222222222222' as const;
const fleet = '0x3333333333333333333333333333333333333333' as const;
const usdc = '0x4444444444444444444444444444444444444444' as const;
const hash = `0x${'ab'.repeat(32)}` as Hex;
const name = 'alpha.fleet.darwinpool.eth';
const node = namehash(name);
const now = 1_800_000_000n;
const consent: AccountConsent = { node, accountChainId: 11155111n, account: account.address, expiresAt: now + 3600n };
const registration = { chainId: 296n, registry, agentId: 7n, owner: account.address, uri: 'ipfs://agent' };
const endpoints = { mcp: 'https://agent.example/mcp', a2a: 'https://agent.example/a2a', x402: 'https://agent.example/quote', context: 'ipfs://context', uaid: 'uaid:alpha' };

function clients(chain = sepolia) {
  const rpc = vi.fn().mockRejectedValue(new Error('Unexpected network request'));
  const publicClient = createPublicClient({ chain, transport: custom({ request: rpc }) });
  const wallet = createWalletClient({ chain, account, transport: custom({ request: rpc }) });
  const chainId = vi.spyOn(publicClient, 'getChainId').mockResolvedValue(chain.id);
  const code = vi.spyOn(publicClient, 'getCode').mockResolvedValue('0x');
  const read = vi.spyOn(publicClient, 'readContract');
  const request = { address: resolver, functionName: 'multicall' };
  const simulate = vi.spyOn(publicClient, 'simulateContract').mockResolvedValue({ request } as never);
  const write = vi.spyOn(wallet, 'writeContract').mockResolvedValue(hash);
  const wait = vi.spyOn(publicClient, 'waitForTransactionReceipt').mockResolvedValue({ status: 'success' } as never);
  return { publicClient, wallet, chainId, code, read, simulate, write, wait, request, rpc };
}
afterEach(() => vi.restoreAllMocks());

describe('ERC-7930 interoperable addresses', () => {
  it.each([1n, 295n, 296n, 11155111n, (1n << 256n) - 1n])('round-trips chain %s with and without an address', (chainId) => {
    expect(decodeInteroperableAddress(encodeInteroperableAddress(chainId, account.address))).toEqual({ chainId, address: account.address });
    expect(decodeInteroperableAddress(encodeInteroperableAddress(chainId))).toEqual({ chainId, address: undefined });
  });
  it('matches the version, EVM chain type and length-prefixed wire format', () => {
    expect(encodeInteroperableAddress(296n, registry)).toBe(`0x0001000002012814${registry.slice(2)}`);
    expect(encodeInteroperableAddress(11155111n)).toBe('0x0001000003aa36a700');
  });
  it.each([0n, -1n, 1n << 256n])('rejects invalid chain %s', (id) => expect(() => encodeInteroperableAddress(id)).toThrow());
  it('rejects invalid EVM addresses', () => expect(() => encodeInteroperableAddress(1n, '0x1234' as Address)).toThrow());
  it.each([
    '0x', '0xzz', '0x0', '0x00020000010100', '0x00010001010100',
    '0x00010000000000', '0x00010000210100', '0x0001000002000100',
    '0x00010000010101', '0x00010000010114', '0x0001000001010000',
  ])('rejects malformed or noncanonical entry %s', (data) => expect(() => decodeInteroperableAddress(data as Hex)).toThrow());
});

describe('ENSIP-25 agent registration', () => {
  function setup() {
    const c = clients(hederaTestnet);
    c.read.mockImplementation(async ({ functionName }) => functionName === 'ownerOf' ? account.address : registration.uri);
    const metadata = vi.fn().mockResolvedValue({ services: [{ name: 'ENS', endpoint: name }] });
    const records = { [registrationKey(296n, registry, 7n)]: '1' };
    return { ...c, metadata, records };
  }
  it('builds the interoperable registry key and checks both ownership and ENS backlink', async () => {
    const c = setup();
    expect(registrationKey(296n, registry, 7n)).toBe(`agent-registration[0x0001000002012814${registry.slice(2)}][7]`);
    expect(await verifyAgentRegistration(name, c.records, registration, c.publicClient, c.metadata)).toBe(true);
    expect(c.read.mock.calls.map(([v]) => [v.functionName, v.args])).toEqual([['ownerOf', [7n]], ['tokenURI', [7n]]]);
    expect(c.metadata).toHaveBeenCalledWith('ipfs://agent');
  });
  it.each(['', '[7]', '7]'])('rejects invalid registry ID %s', (id) => expect(() => registrationKey(296n, registry, id)).toThrow());
  it.each(['owner', 'missing ENS', 'wrong ENS', 'missing registration', 'chain', 'uri', 'rpc', 'metadata'])('fails closed for %s', async (failure) => {
    const c = setup();
    if (failure === 'owner') c.read.mockResolvedValueOnce(other.address);
    if (failure === 'missing ENS') c.metadata.mockResolvedValue({ services: [{ name: 'MCP', endpoint: name }] });
    if (failure === 'wrong ENS') c.metadata.mockResolvedValue({ services: [{ name: 'ENS', endpoint: 'wrong.eth' }] });
    if (failure === 'missing registration') c.records = {};
    if (failure === 'chain') c.chainId.mockResolvedValue(1);
    if (failure === 'uri') c.read.mockResolvedValueOnce(account.address).mockResolvedValueOnce('ipfs://wrong');
    if (failure === 'rpc') c.read.mockRejectedValue(new Error('RPC unavailable'));
    if (failure === 'metadata') c.metadata.mockRejectedValue(new Error('Metadata unavailable'));
    expect(await verifyAgentRegistration(name, c.records, registration, c.publicClient, c.metadata)).toBe(false);
  });
});

describe('ENSIP-26 endpoints', () => {
  it('encodes all endpoint records and verifies them', () => {
    expect(encodeAgentEndpoints(endpoints)).toEqual({ 'agent-endpoint[mcp]': endpoints.mcp, 'agent-endpoint[a2a]': endpoints.a2a, 'agent-endpoint[x402]': endpoints.x402, 'agent-context': endpoints.context, 'agent-uaid': endpoints.uaid });
    expect(verifyAgentEndpoints(encodeAgentEndpoints(endpoints))).toBe(true);
  });
  it.each(['agent-endpoint[mcp]', 'agent-endpoint[a2a]', 'agent-endpoint[x402]', 'agent-context', 'agent-uaid'])('rejects missing %s', (key) => {
    const records = encodeAgentEndpoints(endpoints); delete records[key];
    expect(verifyAgentEndpoints(records)).toBe(false);
  });
  it('rejects malformed URLs, UAIDs and unknown input properties', () => {
    expect(() => encodeAgentEndpoints({ ...endpoints, x402: 'not a URL' })).toThrow();
    expect(() => encodeAgentEndpoints({ ...endpoints, uaid: 'alpha' })).toThrow();
    expect(() => encodeAgentEndpoints({ ...endpoints, extra: true } as typeof endpoints)).toThrow();
  });
});

describe('ENSIP-28 account consent and records', () => {
  it('signs and verifies EOA consent without accessing the network', async () => {
    const c = clients(); const signature = await signAccountConsent(consent, sepolia.id, account);
    expect(await verifyAccountConsent(consent, signature, sepolia.id, c.publicClient, now)).toBe(true);
    expect(c.code).toHaveBeenCalledWith({ address: account.address });
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it('rejects signer mismatch', async () => {
    await expect(signAccountConsent(consent, sepolia.id, other)).rejects.toThrow('Consent signer mismatch');
  });
  it.each(['signature', 'message', 'expired', 'expiry boundary', 'window', 'chain', 'domain', 'zero account', 'empty', 'rpc'])('rejects %s consent', async (failure) => {
    const c = clients(); let value = { ...consent }; let signature = await signAccountConsent(consent, sepolia.id, account);
    if (failure === 'signature') signature = `${signature.slice(0, 2)}${signature.slice(2, 4) === 'ff' ? '00' : 'ff'}${signature.slice(4)}` as Hex;
    if (failure === 'message') value = { ...value, node: zeroHash };
    if (failure === 'expired') value.expiresAt = now - 1n;
    if (failure === 'expiry boundary') value.expiresAt = now;
    if (failure === 'window') value.expiresAt = now + MAX_CONSENT_WINDOW + 1n;
    if (failure === 'chain') c.chainId.mockResolvedValue(296);
    if (failure === 'zero account') value.account = zeroAddress;
    if (failure === 'empty') signature = '0x';
    if (failure === 'rpc') c.code.mockRejectedValue(new Error('RPC down'));
    expect(await verifyAccountConsent(value, signature, failure === 'domain' ? 1 : sepolia.id, c.publicClient, now)).toBe(false);
  });
  it('accepts the maximum consent window', async () => {
    const c = clients(); const value = { ...consent, expiresAt: now + MAX_CONSENT_WINDOW };
    const signature = await signAccountConsent(value, sepolia.id, account);
    expect(await verifyAccountConsent(value, signature, sepolia.id, c.publicClient, now)).toBe(true);
  });
  it('validates ERC-1271 contract consent magic values', async () => {
    const c = clients(); c.code.mockResolvedValue('0x6000'); c.read.mockResolvedValue('0x1626ba7e');
    expect(await verifyAccountConsent(consent, '0x1234', sepolia.id, c.publicClient, now)).toBe(true);
    expect(c.read).toHaveBeenCalledWith(expect.objectContaining({ address: account.address, functionName: 'isValidSignature', args: [expect.stringMatching(/^0x[0-9a-f]{64}$/), '0x1234'] }));
    c.read.mockResolvedValue('0xffffffff');
    expect(await verifyAccountConsent(consent, '0x1234', sepolia.id, c.publicClient, now)).toBe(false);
  });
  it('round-trips owned accounts and rejects duplicates, truncation and noncanonical words', () => {
    const addresses = [account.address, other.address];
    expect(decodeOwnedAccounts(encodeOwnedAccounts(addresses))).toEqual(addresses);
    expect(encodeOwnedAccounts([])).toBe('0x');
    expect(() => encodeOwnedAccounts([account.address, account.address.toLowerCase() as Address])).toThrow('Duplicate');
    expect(() => decodeOwnedAccounts('0x12')).toThrow('Invalid account words');
    const duplicate = encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [account.address, account.address]);
    expect(() => decodeOwnedAccounts(duplicate)).toThrow('Duplicate');
    expect(() => decodeOwnedAccounts(`0x01${encodeOwnedAccounts([account.address]).slice(4)}`)).toThrow();
    expect(accountListKey(296n)).toBe('accounts[296]');
    expect(accountProofKey(296n, account.address)).toBe(`accounts[296][${account.address.toLowerCase()}]`);
  });
  it('round-trips proofs and rejects empty, invalid and noncanonical encodings', async () => {
    const signature = await signAccountConsent(consent, sepolia.id, account);
    const encoded = encodeAccountProof(consent.expiresAt, signature);
    expect(decodeAccountProof(encoded)).toEqual({ expiresAt: consent.expiresAt, signature });
    expect(() => encodeAccountProof(0n, signature)).toThrow();
    expect(() => encodeAccountProof(consent.expiresAt, '0x')).toThrow('Empty');
    expect(() => decodeAccountProof('0x')).toThrow();
    expect(() => decodeAccountProof(`${encoded}00`)).toThrow('Noncanonical');
  });
});

describe('ENSIP-31 payment preferences', () => {
  it('round-trips ordered token and native-currency preferences', () => {
    const entries = [{ chainId: 296n, address: usdc }, { chainId: 11155111n }];
    expect(decodePaymentPreferences(encodePaymentPreferences(entries))).toEqual(entries);
    expect(decodePaymentPreferences(encodePaymentPreferences([]))).toEqual([]);
  });
  it.each([295n, 296n] as const)('places Hedera %s USDC first and Sepolia native ETH second', (chain) => {
    expect(decodePaymentPreferences(darwinPaymentPreferences(chain, usdc))).toEqual([{ chainId: chain, address: usdc }, { chainId: 11155111n }]);
  });
  it('rejects duplicate entries and malformed trailing entries', () => {
    expect(() => encodePaymentPreferences([{ chainId: 1n }, { chainId: 1n }])).toThrow('Duplicate');
    expect(() => decodePaymentPreferences(`${darwinPaymentPreferences(296n, usdc)}00`)).toThrow();
  });
});

describe('ENS EAC roles', () => {
  it('enforces exactly the low bit of each nybble across both role halves', () => {
    for (let bit = 0n; bit < 256n; bit++) {
      if (bit % 4n === 0n) expect(() => validateRoles(1n << bit)).not.toThrow();
      else expect(() => validateRoles(1n << bit)).toThrow('nybble');
    }
    expect(() => validateRoles(ROLE_SET_TEXT | ROLE_SET_DATA | ROLE_LIVE_SIGNER)).not.toThrow();
    for (const value of [0n, -1n, 1n << 256n, 3n]) expect(() => validateRoles(value)).toThrow();
  });
  it('moves regular roles into the admin half only', () => {
    expect(adminRoles(ROLE_SET_TEXT | ROLE_SET_DATA)).toBe((ROLE_SET_TEXT | ROLE_SET_DATA) << 128n);
    expect(adminRoles(ROLE_SET_TEXT)).toBe(ROLE_CHILD_DELEGATION_ADMIN);
    expect(() => adminRoles(ROLE_CHILD_DELEGATION_ADMIN)).toThrow('Expected regular');
  });
  it('grants and revokes the configured signer role through simulation and confirmation', async () => {
    const c = clients(); const eac = new EacClient(c.publicClient, c.wallet, registry);
    expect(await eac.grantAgentRoles(7n, other.address)).toBe(hash);
    expect(await eac.revokeAgentRoles(7n, other.address)).toBe(hash);
    expect(c.simulate.mock.calls.map(([v]) => [v.functionName, v.args])).toEqual([['grantRoles', [7n, ROLE_LIVE_SIGNER, other.address]], ['revokeRoles', [7n, ROLE_LIVE_SIGNER, other.address]]]);
    expect(c.write).toHaveBeenCalledWith(c.request); expect(c.wait).toHaveBeenCalledTimes(2);
    expect(() => eac.grantAgentRoles(7n, other.address, 2n)).toThrow('nybble');
    expect(() => eac.revokeAgentRoles(7n, other.address, 0n)).toThrow();
  });
  it('delegates only when the sender is the parent and has the matching admin role', async () => {
    const c = clients(); const eac = new EacClient(c.publicClient, c.wallet, registry); c.read.mockResolvedValue(true);
    expect(await eac.delegateRolesToChild(7n, account.address, other.address)).toBe(hash);
    expect(c.read).toHaveBeenCalledWith(expect.objectContaining({ functionName: 'hasRoles', args: [7n, adminRoles(ROLE_SET_TEXT), account.address] }));
    expect(c.simulate).toHaveBeenCalledWith(expect.objectContaining({ functionName: 'grantRoles', args: [7n, ROLE_SET_TEXT, other.address] }));
    c.simulate.mockClear(); c.read.mockResolvedValue(false);
    await expect(eac.delegateRolesToChild(7n, account.address, other.address)).rejects.toThrow('Parent lacks');
    await expect(eac.delegateRolesToChild(7n, other.address, account.address)).rejects.toThrow('sent by parent');
    expect(c.simulate).not.toHaveBeenCalled();
  });
  it('fails closed for chain mismatch and reverted receipts', async () => {
    const c = clients(); const eac = new EacClient(c.publicClient, c.wallet, registry);
    c.chainId.mockResolvedValueOnce(1);
    await expect(eac.grantAgentRoles(7n, other.address)).rejects.toThrow('chain mismatch');
    expect(c.write).not.toHaveBeenCalled();
    c.wait.mockResolvedValueOnce({ status: 'reverted' } as never);
    await expect(eac.revokeAgentRoles(7n, other.address)).rejects.toThrow('reverted');
  });
});

async function fleetFixture() {
  const c = clients(); const hedera = clients(hederaTestnet);
  const client = new EnsFleetClient(c.publicClient, c.wallet, { registry, resolver, fleetController: fleet });
  const accounts = await Promise.all([296n, 11155111n].map(async (accountChainId) => {
    const value = { ...consent, accountChainId };
    return { consent: value, signature: await signAccountConsent(value, sepolia.id, account) };
  }));
  const input: AgentRecordInput = { registration, endpoints, accounts, payments: [{ chainId: 296n, address: usdc }, { chainId: 11155111n }], darwin: { status: 'alive', generation: 1, parent: 'parent.fleet.darwinpool.eth', genome: { hash, url: 'https://agent.example/genome' }, pnl: { netMargin: '0.25', hcsUrl: 'https://hashscan.io/testnet/topic/1' } } };
  const text: Record<string, string> = { ...encodeAgentEndpoints(endpoints), 'darwinpool.status': 'alive', [registrationKey(296n, registry, 7n)]: '1' };
  const data: Record<string, Hex> = {
    'accounts-chains': encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [296n, 11155111n]),
    'payment-preference': `0x0001000002012814${usdc.slice(2)}0001000003aa36a700`,
  };
  for (const entry of accounts) {
    data[accountListKey(entry.consent.accountChainId)] = encodeOwnedAccounts([account.address]);
    data[accountProofKey(entry.consent.accountChainId, account.address)] = encodeAccountProof(entry.consent.expiresAt, entry.signature);
  }
  c.read.mockImplementation(async ({ functionName, args }) => {
    if (functionName === 'text') return text[String(args?.[1])] ?? '';
    if (functionName === 'data') return data[String(args?.[1])] ?? '0x';
    if (functionName === 'signerRole') return ROLE_LIVE_SIGNER;
    if (functionName === 'hasRoles') return true;
    throw new Error(`Unexpected read: ${functionName}`);
  });
  hedera.read.mockImplementation(async ({ functionName }) => functionName === 'ownerOf' ? account.address : registration.uri);
  const metadata = vi.fn().mockResolvedValue({ services: [{ name: 'ENS', endpoint: name }] });
  const ctx = { registration, signer: account.address, accountClients: new Map([[296n, hedera.publicClient], [11155111n, c.publicClient]]), readMetadata: metadata, now };
  return { ...c, hedera, client, input, text, data, ctx };
}
function profileCalls(calls: readonly Hex[]) {
  return calls.map((data) => decodeFunctionData({ abi: [...resolverAbi, ...eacAbi], data }));
}

describe('EnsFleetClient', () => {
  it('writes endpoints, Darwin metadata, registration, owned-account proofs and payments in one multicall', async () => {
    const c = await fleetFixture();
    expect(await c.client.setAgentRecords(name, c.input)).toBe(hash);
    const call = c.simulate.mock.calls[0]![0];
    expect(call).toMatchObject({ address: resolver, functionName: 'multicall', value: 0n });
    const decoded = profileCalls(call.args![0] as Hex[]);
    const texts = Object.fromEntries(decoded.filter((v) => v.functionName === 'setText').map((v) => [v.args![1], v.args![2]]));
    const data = Object.fromEntries(decoded.filter((v) => v.functionName === 'setData').map((v) => [v.args![1], v.args![2]]));
    expect(decoded.every((v) => v.args![0] === node)).toBe(true);
    expect(texts).toMatchObject({ ...encodeAgentEndpoints(endpoints), 'darwinpool.status': 'alive', 'darwinpool.generation': '1', [registrationKey(296n, registry, 7n)]: '1' });
    expect(JSON.parse(texts['darwinpool.genome'] as string)).toEqual(c.input.darwin.genome);
    expect(JSON.parse(texts['darwinpool.pnl'] as string)).toEqual(c.input.darwin.pnl);
    for (const entry of c.input.accounts) {
      expect(decodeOwnedAccounts(data[accountListKey(entry.consent.accountChainId)] as Hex)).toEqual([account.address]);
      expect(decodeAccountProof(data[accountProofKey(entry.consent.accountChainId, account.address)] as Hex)).toEqual({ expiresAt: entry.consent.expiresAt, signature: entry.signature });
    }
    expect(decodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], data['accounts-chains'] as Hex)).toEqual([296n, 11155111n]);
    expect(c.write).toHaveBeenCalledWith(c.request);
  });
  it.each(['name', 'Hedera', 'Sepolia', 'chain'])('rejects record writes with invalid %s', async (failure) => {
    const c = await fleetFixture();
    if (failure === 'name') c.input.accounts[0]!.consent.node = zeroHash;
    if (failure === 'Hedera') c.input.accounts = c.input.accounts.filter((v) => v.consent.accountChainId !== 296n);
    if (failure === 'Sepolia') c.input.accounts = c.input.accounts.filter((v) => v.consent.accountChainId !== 11155111n);
    if (failure === 'chain') c.chainId.mockResolvedValue(1);
    await expect(c.client.setAgentRecords(name, c.input)).rejects.toThrow(failure === 'name' ? 'Consent name mismatch' : failure === 'chain' ? 'chain mismatch' : 'owned accounts required');
    expect(c.write).not.toHaveBeenCalled();
  });
  it('resolves real text/data reads and passes all six independent checks', async () => {
    const c = await fleetFixture(); const result = await c.client.verifyAgentEnsRecords(name, c.ctx);
    expect(result).toEqual({ ensip25: true, ensip26: true, ensip28: true, ensip31: true, eacActive: true, statusAlive: true, allPassed: true, details: {} });
    expect(c.read).toHaveBeenCalledWith(expect.objectContaining({ functionName: 'hasRoles', args: [BigInt(node), ROLE_LIVE_SIGNER, account.address] }));
  });
  it.each([
    ['registration', 'ensip25'], ['endpoints', 'ensip26'], ['bad consent', 'ensip28'], ['expired consent', 'ensip28'],
    ['missing account client', 'ensip28'], ['missing Hedera', 'ensip28'], ['wrong signer', 'ensip28'],
    ['payment order', 'ensip31'], ['native Hedera', 'ensip31'], ['role revoked', 'eacActive'], ['role mismatch', 'eacActive'], ['pruned', 'statusAlive'],
  ] as const)('fails the %s check without masking other results', async (failure, key) => {
    const c = await fleetFixture();
    if (failure === 'registration') c.ctx.readMetadata.mockResolvedValue({ services: [] });
    if (failure === 'endpoints') delete c.text['agent-endpoint[mcp]'];
    if (failure === 'bad consent') c.data[accountProofKey(296n, account.address)] = encodeAccountProof(consent.expiresAt, '0x1234');
    if (failure === 'expired consent') c.ctx.now = consent.expiresAt;
    if (failure === 'missing account client') c.ctx.accountClients.delete(11155111n);
    if (failure === 'missing Hedera') c.data[accountListKey(296n)] = '0x';
    if (failure === 'wrong signer') c.ctx.signer = other.address;
    if (failure === 'payment order') c.data['payment-preference'] = '0x0001000003aa36a700';
    if (failure === 'native Hedera') c.data['payment-preference'] = '0x00010000020128000001000003aa36a700';
    if (failure === 'role revoked' || failure === 'role mismatch') {
      const original = c.read.getMockImplementation()!;
      c.read.mockImplementation(async (args) => args.functionName === 'hasRoles' ? false : args.functionName === 'signerRole' && failure === 'role mismatch' ? ROLE_SET_TEXT : original(args));
    }
    if (failure === 'pruned') c.text['darwinpool.status'] = 'pruned';
    const result = await c.client.verifyAgentEnsRecords(name, c.ctx);
    expect(result[key]).toBe(false); expect(result.allPassed).toBe(false);
    expect(result.details[key]).toBe('Validation failed');
    for (const otherKey of ['ensip25', 'ensip26', 'ensip28', 'ensip31', 'eacActive', 'statusAlive'] as const) if (otherKey !== key) expect(result[otherKey]).toBe(true);
  });
  it('reports resolution failures instead of throwing', async () => {
    const c = await fleetFixture(); c.read.mockRejectedValue(new Error('Resolver unavailable'));
    expect(await c.client.verifyAgentEnsRecords(name, c.ctx)).toMatchObject({ allPassed: false, details: { resolution: expect.stringContaining('Resolver unavailable') } });
  });
  it('revokes signer and per-key roles, prunes ENS status, then records the ENS transaction in the fleet', async () => {
    const c = await fleetFixture();
    expect(await c.client.revokeAndPruneAgent(name, account.address)).toEqual({ roleTx: hash, ensTx: hash, fleetTx: hash });
    const calls = c.simulate.mock.calls.map(([v]) => v);
    expect(calls.map((v) => [v.address, v.functionName])).toEqual([[registry, 'revokeRoles'], [resolver, 'multicall'], [fleet, 'pruneAgent']]);
    expect(calls[0]!.args).toEqual([BigInt(node), ROLE_LIVE_SIGNER, account.address]);
    const edits = profileCalls(calls[1]!.args![0] as Hex[]);
    expect(edits.slice(0, 3).map((v) => v.args)).toEqual(['agent-endpoint[x402]', 'darwinpool.quote', 'darwinpool.pricing'].map((key) => [resolverResource(node, key), ROLE_SET_TEXT | ROLE_CHILD_DELEGATION_ADMIN, account.address]));
    expect(edits[3]).toMatchObject({ functionName: 'setText', args: [node, 'darwinpool.status', 'pruned'] });
    expect(calls[2]!.args).toEqual([node, hash]);
  });
  it('stops pruning when role revocation reverts', async () => {
    const c = await fleetFixture(); c.wait.mockResolvedValue({ status: 'reverted' } as never);
    await expect(c.client.revokeAndPruneAgent(name, account.address)).rejects.toThrow('reverted');
    expect(c.simulate).toHaveBeenCalledTimes(1);
  });
  it('syncs profile records while replacing every source proof with mainnet-specific consent', async () => {
    const c = await fleetFixture(); const target = clients(mainnet);
    const mainnetClient = new EnsFleetClient(target.publicClient, target.wallet, { registry, resolver, fleetController: fleet });
    const proofs = await Promise.all(c.input.accounts.map(async ({ consent }) => ({ consent, signature: await signAccountConsent(consent, 1, account) })));
    expect(await c.client.syncMainnetSubname(name, registration, mainnetClient, proofs)).toBe(hash);
    const calls = profileCalls(target.simulate.mock.calls[0]![0].args![0] as Hex[]);
    for (const entry of proofs) {
      const call = calls.find((v) => v.args![1] === accountProofKey(entry.consent.accountChainId, account.address));
      expect(decodeAccountProof(call!.args![2] as Hex).signature).toBe(entry.signature);
      expect(entry.signature).not.toBe(c.input.accounts.find((v) => v.consent.accountChainId === entry.consent.accountChainId)!.signature);
    }
    expect(c.write).not.toHaveBeenCalled(); expect(target.write).toHaveBeenCalledTimes(1);
  });
  it.each(['destination', 'missing proof', 'wrong node'])('rejects mainnet sync with %s', async (failure) => {
    const c = await fleetFixture(); const target = clients(mainnet);
    const mainnetClient = new EnsFleetClient(target.publicClient, target.wallet, { registry, resolver, fleetController: fleet });
    if (failure === 'destination') target.chainId.mockResolvedValue(11155111);
    const proofs = failure === 'missing proof' ? [] : c.input.accounts.map((v) => ({ ...v, consent: { ...v.consent, node: failure === 'wrong node' ? zeroHash : node } }));
    await expect(c.client.syncMainnetSubname(name, registration, mainnetClient, proofs)).rejects.toThrow(failure === 'destination' ? 'Mainnet destination' : failure === 'missing proof' ? 'Mainnet-specific consent' : 'Consent name mismatch');
    expect(target.write).not.toHaveBeenCalled();
  });
});

describe('EnsMirrorRelayer', () => {
  function setup() {
    const source = clients(mainnet); const target = clients(); target.read.mockResolvedValue(zeroAddress);
    const receipt = vi.spyOn(source.publicClient, 'getTransactionReceipt').mockResolvedValue({ status: 'success' } as never);
    const transaction = vi.spyOn(source.publicClient, 'getTransaction').mockResolvedValue({ to: resolver } as never);
    const relayer = new EnsMirrorRelayer(source.publicClient, target.publicClient, target.wallet, fleet);
    return { source, target, receipt, transaction, relayer };
  }
  it('relays a successful resolver proof only into a mirror-mode fleet', async () => {
    const c = setup();
    expect(await c.relayer.updateAgentFromMirror(node, account.address, true, other.address, hash, resolver)).toBe(hash);
    expect(c.receipt).toHaveBeenCalledWith({ hash }); expect(c.transaction).toHaveBeenCalledWith({ hash });
    expect(c.target.simulate).toHaveBeenCalledWith(expect.objectContaining({ address: fleet, functionName: 'updateAgentFromMirror', args: [node, account.address, true, other.address, hash] }));
  });
  it.each(['missing proof', 'reverted', 'wrong target', 'contract creation', 'not mirror'])('rejects %s without writing', async (failure) => {
    const c = setup();
    if (failure === 'reverted') c.receipt.mockResolvedValue({ status: 'reverted' } as never);
    if (failure === 'wrong target') c.transaction.mockResolvedValue({ to: registry } as never);
    if (failure === 'contract creation') c.transaction.mockResolvedValue({ to: null } as never);
    if (failure === 'not mirror') c.target.read.mockResolvedValue(registry);
    await expect(c.relayer.updateAgentFromMirror(node, account.address, false, other.address, failure === 'missing proof' ? zeroHash : hash, resolver)).rejects.toThrow(failure === 'missing proof' ? 'ENS proof required' : failure === 'not mirror' ? 'not in mirror mode' : 'Invalid ENS transaction proof');
    expect(c.target.write).not.toHaveBeenCalled();
  });
});
