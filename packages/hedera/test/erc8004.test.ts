import { describe, it, expect, vi } from 'vitest';
import { createPublicClient, createWalletClient, custom, encodeAbiParameters, type Hex } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { HEDERA_TESTNET_ERC8004 } from '@darwinpool/shared';
import { Erc8004Client } from '../src/erc8004.js';
const hash = `0x${'11'.repeat(32)}` as Hex;
const account = privateKeyToAccount(generatePrivateKey());
function makeClient() {
  const publicClient = createPublicClient({ chain: hederaTestnet, transport: custom({ request: vi.fn() }) });
  const walletClient = createWalletClient({ chain: hederaTestnet, transport: custom({ request: vi.fn() }), account });
  const getCode = vi.spyOn(publicClient, 'getCode').mockResolvedValue('0x6000');
  const simulate = vi.spyOn(publicClient, 'simulateContract').mockResolvedValue({ request: {} } as never);
  const write = vi.spyOn(walletClient, 'writeContract').mockResolvedValue(hash);
  const wait = vi.spyOn(publicClient, 'waitForTransactionReceipt').mockResolvedValue({ status: 'success' } as never);
  const read = vi.spyOn(publicClient, 'readContract');
  return { client: new Erc8004Client(publicClient, walletClient, { ...HEDERA_TESTNET_ERC8004, validation: '0x1111111111111111111111111111111111111111' }), getCode, simulate, write, wait, read };
}
describe('ERC-8004 reference ABI integration', () => {
  it('simulates, submits and confirms identity, URI, reputation and validation writes', async () => {
    const { client, simulate, write, wait } = makeClient();
    await client.registerAgent('ipfs://agent'); await client.setAgentUri(1n, 'ipfs://new');
    await client.giveFeedback(1n, -25n, 2, 'quality', '', '', 'ipfs://feedback', hash);
    await client.requestValidation(account.address, 1n, 'ipfs://request', hash);
    expect(simulate.mock.calls.map(([v]) => v.functionName)).toEqual(['register', 'setAgentURI', 'giveFeedback', 'validationRequest']);
    expect(simulate.mock.calls[2]?.[0].args).toEqual([1n, -25n, 2, 'quality', '', '', 'ipfs://feedback', hash]);
    expect(write).toHaveBeenCalledTimes(4); expect(wait).toHaveBeenCalledTimes(4);
  });
  it('reads agent ownership, feedback summaries and validation statuses', async () => {
    const { client, read } = makeClient();
    read.mockResolvedValueOnce('ipfs://agent').mockResolvedValueOnce(account.address).mockResolvedValueOnce(account.address);
    expect(await client.getAgent(1n)).toEqual({ id: 1n, uri: 'ipfs://agent', owner: account.address, wallet: account.address });
    read.mockResolvedValueOnce([1n, -25n, 2]); expect(await client.getSummary(1n, [account.address])).toEqual([1n, -25n, 2]);
    read.mockResolvedValueOnce([account.address, 1n, 100, hash, 'ok', 1n]); await client.getValidationStatus(hash);
    expect(read.mock.lastCall?.[0].functionName).toBe('getValidationStatus');
    expect(() => client.getSummary(1n, [])).toThrow('filter');
  });
  it('fails closed on missing deployments and reverted receipts', async () => {
    const { client, getCode, write, wait } = makeClient();
    getCode.mockResolvedValueOnce(undefined); await expect(client.registerAgent('x')).rejects.toThrow('not deployed'); expect(write).not.toHaveBeenCalled();
    wait.mockResolvedValueOnce({ status: 'reverted' } as never); await expect(client.registerAgent('x')).rejects.toThrow('reverted');
    expect(() => Erc8004Client.create('mainnet', account)).toThrow('Explicit');
    const noValidation = Erc8004Client.create('testnet', account);
    expect(() => noValidation.getValidationStatus(hash)).toThrow('configured');
  });
  it('encodes actual read RPC calls against the reputation registry', async () => {
    const request = vi.fn().mockResolvedValue(encodeAbiParameters([{ type: 'uint64' }, { type: 'int128' }, { type: 'uint8' }], [2n, 125n, 2]));
    const publicClient = createPublicClient({ chain: hederaTestnet, transport: custom({ request }) });
    const wallet = createWalletClient({ chain: hederaTestnet, transport: custom({ request }), account });
    const client = new Erc8004Client(publicClient, wallet, HEDERA_TESTNET_ERC8004);
    expect(await client.getSummary(1n, [account.address])).toEqual([2n, 125n, 2]);
    expect(request.mock.calls[0]?.[0].method).toBe('eth_call');
    expect(request.mock.calls[0]?.[0].params[0].to.toLowerCase()).toBe(HEDERA_TESTNET_ERC8004.reputation.toLowerCase());
  });
});
