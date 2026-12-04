import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, labelhash, namehash, parseAbi, zeroAddress, zeroHash, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import { EacClient, ROLE_SET_TEXT, ROLE_CHILD_DELEGATION_ADMIN, eacAbi, registryAbi, resolverResource, sendContract } from './eac.js';
import { accountListKey, accountProofKey, decodeAccountProof, decodeOwnedAccounts, decodePaymentPreferences, encodeAccountProof, encodeAgentEndpoints, encodeDarwinRecords, encodeOwnedAccounts, encodePaymentPreferences, registrationKey, verifyAccountConsent, verifyAgentEndpoints, verifyAgentRegistration, type AccountConsent, type AgentEndpoints, type DarwinRecords, type PaymentPreference, type Registration } from './records.js';

export const SEPOLIA_ETH_REGISTRY = '0x67b728a792e789a8978b30cf1b3b641f19354b43' as const;
export const SEPOLIA_UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' as const;
export const resolverAbi = parseAbi(['function text(bytes32 node, string key) view returns (string)', 'function data(bytes32 node, string key) view returns (bytes)', 'function setText(bytes32 node, string key, string value)', 'function setData(bytes32 node, string key, bytes value)', 'function multicall(bytes[] data) returns (bytes[])']);
export interface AgentRecordInput { registration: Registration; endpoints: AgentEndpoints; accounts: { consent: AccountConsent; signature: Hex }[]; payments: PaymentPreference[]; darwin: DarwinRecords }
export interface AgentProfile { name: string; node: Hex; text: Record<string, string>; data: Record<string, Hex> }
export interface VerificationContext { registration: Registration; signer: Address; accountClients: ReadonlyMap<bigint, PublicClient>; readMetadata: (uri: string) => Promise<{ services?: { name: string; endpoint: string }[] }>; now?: bigint }
const baseTextKeys = ['agent-endpoint[mcp]', 'agent-endpoint[a2a]', 'agent-endpoint[x402]', 'agent-context', 'agent-uaid', 'darwinpool.status', 'darwinpool.generation', 'darwinpool.parent', 'darwinpool.genome', 'darwinpool.pnl'];
export class EnsFleetClient {
  readonly eac: EacClient;
  constructor(readonly publicClient: PublicClient, readonly walletClient: WalletClient, readonly config: { registry: Address; resolver: Address; fleetController: Address; signerRole?: bigint; suffix?: string }) { this.eac = new EacClient(publicClient, walletClient, config.registry, config.signerRole); }
  private agentName(label: string) { if (!label || label.includes('.')) throw new Error('Expected one agent label'); const name = `${label}.${this.config.suffix ?? 'fleet.darwinpool.eth'}`; namehash(name); return name; }
  async createAgentSubname(label: string, owner: Address, expiry: bigint) {
    this.agentName(label);
    const hash = await sendContract(this.publicClient, this.walletClient, this.config.registry, registryAbi, 'register', [label, owner, zeroAddress, this.config.resolver, this.eac.signerRole, expiry]);
    return { name: this.agentName(label), node: namehash(this.agentName(label)), transactionHash: hash };
  }
  async grantAgentRecordRoles(name: string, agent: Address, allowDelegation = false) {
    const node = namehash(name); const resource = resolverResource(node);
    const calls = ['agent-endpoint[x402]', 'darwinpool.quote', 'darwinpool.pricing'].map((key) => encodeFunctionData({ abi: eacAbi, functionName: 'grantRoles', args: [resolverResource(node, key), ROLE_SET_TEXT | (allowDelegation ? ROLE_CHILD_DELEGATION_ADMIN : 0n), agent] }));
    // Per-key resources never grant permission over identity, account proofs, or liveness records.
    return { resource, transactionHash: await sendContract(this.publicClient, this.walletClient, this.config.resolver, resolverAbi, 'multicall', [calls]) };
  }
  async setAgentRecords(name: string, input: AgentRecordInput) {
    const node = namehash(name); const chainId = await this.publicClient.getChainId();
    const text = { ...encodeAgentEndpoints(input.endpoints), ...encodeDarwinRecords(input.darwin), [registrationKey(input.registration.chainId, input.registration.registry, input.registration.agentId)]: '1' };
    const data: Record<string, Hex> = { 'payment-preference': encodePaymentPreferences(input.payments) };
    const byChain = new Map<bigint, Address[]>();
    for (const { consent, signature } of input.accounts) {
      if (consent.node !== node) throw new Error('Consent name mismatch');
      const list = byChain.get(consent.accountChainId) ?? []; list.push(consent.account); byChain.set(consent.accountChainId, list);
      data[accountProofKey(consent.accountChainId, consent.account)] = encodeAccountProof(consent.expiresAt, signature);
    }
    if (!byChain.has(11155111n) || ![295n, 296n].some((id) => byChain.has(id))) throw new Error('Hedera and Sepolia owned accounts required');
    for (const [id, accounts] of byChain) data[accountListKey(id)] = encodeOwnedAccounts(accounts);
    data['accounts-chains'] = (await import('viem')).encodeAbiParameters([...byChain].map(() => ({ type: 'uint256' })), [...byChain.keys()]);
    if (this.walletClient.chain?.id !== chainId) throw new Error('Wallet/RPC chain mismatch');
    return this.writeProfile({ name, node, text, data });
  }
  private writeProfile(profile: AgentProfile) {
    const calls = [...Object.entries(profile.text).map(([key, value]) => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [profile.node, key, value] })), ...Object.entries(profile.data).map(([key, value]) => encodeFunctionData({ abi: resolverAbi, functionName: 'setData', args: [profile.node, key, value] }))];
    return sendContract(this.publicClient, this.walletClient, this.config.resolver, resolverAbi, 'multicall', [calls]);
  }
  async resolveAgentProfile(name: string, registration: Registration): Promise<AgentProfile> {
    const node = namehash(name); const text: Record<string, string> = {}; const data: Record<string, Hex> = {};
    await Promise.all([...baseTextKeys, registrationKey(registration.chainId, registration.registry, registration.agentId)].map(async (key) => { text[key] = await this.publicClient.readContract({ address: this.config.resolver, abi: resolverAbi, functionName: 'text', args: [node, key] }); }));
    const readData = async (key: string) => { data[key] = await this.publicClient.readContract({ address: this.config.resolver, abi: resolverAbi, functionName: 'data', args: [node, key] }); return data[key]!; };
    await readData('payment-preference');
    const chains = await readData('accounts-chains');
    const chainIds: readonly bigint[] = chains === '0x' ? [295n, 296n, 11155111n] : decodeAbiParameters(Array.from({ length: (chains.length - 2) / 64 }, () => ({ type: 'uint256' } as const)), chains) as readonly bigint[];
    if (chainIds.length > 64) throw new Error('Too many owned account chains');
    for (const id of chainIds) {
      const accounts = await readData(accountListKey(id));
      if (accounts !== '0x') for (const account of decodeOwnedAccounts(accounts)) await readData(accountProofKey(id, account));
    }
    return { name, node, text, data };
  }
  async verifyAgentEnsRecords(name: string, ctx: VerificationContext) {
    const details: Record<string, string> = {}; const result = { ensip25: false, ensip26: false, ensip28: false, ensip31: false, eacActive: false, statusAlive: false, allPassed: false, details };
    let profile: AgentProfile;
    try { profile = await this.resolveAgentProfile(name, ctx.registration); } catch (error) { details.resolution = String(error); return result; }
    const check = async (key: Exclude<keyof typeof result, 'details' | 'allPassed'>, fn: () => boolean | Promise<boolean>) => { try { result[key] = await fn(); if (!result[key]) details[key] = 'Validation failed'; } catch (error) { details[key] = String(error); } };
    await check('ensip25', async () => { const client = ctx.accountClients.get(ctx.registration.chainId); return !!client && verifyAgentRegistration(name, profile.text, ctx.registration, client, ctx.readMetadata); });
    await check('ensip26', () => verifyAgentEndpoints(profile.text));
    await check('ensip28', async () => {
      const listed = Object.entries(profile.data).filter(([key]) => /^accounts\[\d+\]$/.test(key)); let hedera = false; let sepolia = false; let count = 0;
      for (const [key, value] of listed) {
        const id = BigInt(key.slice(9, -1)); const client = ctx.accountClients.get(id);
        if (value === '0x') continue;
        for (const account of decodeOwnedAccounts(value)) {
          count++; hedera ||= id === 295n || id === 296n; sepolia ||= id === 11155111n && account.toLowerCase() === ctx.signer.toLowerCase();
          const proof = decodeAccountProof(profile.data[accountProofKey(id, account)] ?? '0x');
          if (!client || !await verifyAccountConsent({ node: profile.node, accountChainId: id, account, expiresAt: proof.expiresAt }, proof.signature, await this.publicClient.getChainId(), client, ctx.now)) return false;
        }
      }
      return count >= 2 && hedera && sepolia;
    });
    await check('ensip31', () => { const entries = decodePaymentPreferences(profile.data['payment-preference'] ?? '0x'); return entries.length >= 2 && [295n, 296n].includes(entries[0]!.chainId) && !!entries[0]!.address && entries[1]!.chainId === 11155111n && !entries[1]!.address; });
    await check('eacActive', async () => {
      const configured = await this.publicClient.readContract({ address: this.config.fleetController, abi: parseAbi(['function signerRole() view returns (uint256)']), functionName: 'signerRole' });
      if (configured !== this.eac.signerRole) return false;
      // FleetController currently queries namehash directly, not the registry's versioned label resource.
      return this.eac.hasAgentSignerRole(BigInt(profile.node), ctx.signer);
    });
    await check('statusAlive', () => profile.text['darwinpool.status'] === 'alive');
    result.allPassed = result.ensip25 && result.ensip26 && result.ensip28 && result.ensip31 && result.eacActive && result.statusAlive;
    return result;
  }
  async revokeAndPruneAgent(name: string, signer: Address) {
    const node = namehash(name);
    const roleTx = await this.eac.revokeAgentRoles(BigInt(node), signer);
    const edits = ['agent-endpoint[x402]', 'darwinpool.quote', 'darwinpool.pricing'].map((key) => encodeFunctionData({ abi: eacAbi, functionName: 'revokeRoles', args: [resolverResource(node, key), ROLE_SET_TEXT | ROLE_CHILD_DELEGATION_ADMIN, signer] }));
    edits.push(encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [node, 'darwinpool.status', 'pruned'] }));
    const ensTx = await sendContract(this.publicClient, this.walletClient, this.config.resolver, resolverAbi, 'multicall', [edits]);
    const fleetTx = await sendContract(this.publicClient, this.walletClient, this.config.fleetController, parseAbi(['function pruneAgent(bytes32 node, bytes32 ensTxHash)']), 'pruneAgent', [node, ensTx]);
    return { roleTx, ensTx, fleetTx };
  }
  async syncMainnetSubname(name: string, registration: Registration, mainnet: EnsFleetClient, mainnetConsents: AgentRecordInput['accounts']) {
    if (await mainnet.publicClient.getChainId() !== 1) throw new Error('Mainnet destination required');
    const profile = await this.resolveAgentProfile(name, registration);
    for (const key of Object.keys(profile.data)) if (key.startsWith('accounts[') && /\]\[/.test(key)) delete profile.data[key];
    for (const { consent, signature } of mainnetConsents) { if (consent.node !== namehash(name)) throw new Error('Consent name mismatch'); profile.data[accountProofKey(consent.accountChainId, consent.account)] = encodeAccountProof(consent.expiresAt, signature); }
    for (const [key, value] of Object.entries(profile.data)) if (/^accounts\[\d+\]$/.test(key)) for (const account of decodeOwnedAccounts(value)) if (!profile.data[accountProofKey(BigInt(key.slice(9, -1)), account)]) throw new Error('Mainnet-specific consent required for every account');
    return mainnet.writeProfile(profile);
  }
}
export class EnsMirrorRelayer {
  constructor(readonly source: PublicClient, readonly target: PublicClient, readonly wallet: WalletClient, readonly fleet: Address) {}
  async updateAgentFromMirror(node: Hex, signer: Address, alive: boolean, recipient: Address, ensTxHash: Hex, expectedEnsTarget: Address) {
    if (ensTxHash === zeroHash) throw new Error('ENS proof required');
    const receipt = await this.source.getTransactionReceipt({ hash: ensTxHash });
    const transaction = await this.source.getTransaction({ hash: ensTxHash });
    if (receipt.status !== 'success' || transaction.to?.toLowerCase() !== expectedEnsTarget.toLowerCase()) throw new Error('Invalid ENS transaction proof');
    const registry = await this.target.readContract({ address: this.fleet, abi: parseAbi(['function ensRegistry() view returns (address)']), functionName: 'ensRegistry' });
    if (registry !== zeroAddress) throw new Error('FleetController is not in mirror mode');
    return sendContract(this.target, this.wallet, this.fleet, parseAbi(['function updateAgentFromMirror(bytes32 node, address signer, bool alive, address recipient, bytes32 ensTxHash)']), 'updateAgentFromMirror', [node, signer, alive, recipient, ensTxHash]);
  }
}
