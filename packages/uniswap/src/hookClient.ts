import { z } from 'zod';
import { encodeAbiParameters, parseAbi, toHex, zeroAddress, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import { darwinFeeHookAbi, fleetControllerAbi } from './abis.js';
import { encodeQuoteHookData, type RiskQuote } from '@darwinpool/shared';
import { decodeEventLog } from 'viem';

export async function writeContract(publicClient: PublicClient, walletClient: WalletClient, address: Address, abi: import('viem').Abi, functionName: string, args: readonly unknown[], value = 0n) {
  if (!walletClient.account || !walletClient.chain) throw new Error('Wallet account and chain required');
  if (await publicClient.getChainId() !== walletClient.chain.id) throw new Error('Wallet/RPC chain mismatch');
  const { request } = await publicClient.simulateContract({ address, abi, functionName, args, account: walletClient.account, chain: walletClient.chain, value });
  const hash = await walletClient.writeContract(request);
  if ((await publicClient.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error(`Transaction reverted: ${hash}`);
  return hash;
}
export const poolKeyComponents = [{ name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] as const;
export interface HookSwap { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address; zeroForOne: boolean; amountIn: bigint; amountOutMinimum: bigint; deadline: bigint; quote?: RiskQuote; signature?: Hex }
export const universalRouterAbi = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']);
export class DarwinHookClient {
  constructor(readonly publicClient: PublicClient, readonly walletClient: WalletClient, readonly hook: Address, readonly fleet: Address) {}
  getAgentStatus(node: Hex) { return this.publicClient.readContract({ address: this.fleet, abi: fleetControllerAbi, functionName: 'agents', args: [node] }); }
  isAgentQuoteEligible(node: Hex, signer: Address) { return this.publicClient.readContract({ address: this.fleet, abi: fleetControllerAbi, functionName: 'isAgentQuoteEligible', args: [node, signer] }); }
  rebateRecipient(node: Hex) { return this.publicClient.readContract({ address: this.fleet, abi: fleetControllerAbi, functionName: 'rebateRecipient', args: [node] }); }
  rebateBps() { return this.publicClient.readContract({ address: this.hook, abi: darwinFeeHookAbi, functionName: 'rebateBps' }); }
  claimableRebates(recipient: Address, currency: Address) { return this.publicClient.readContract({ address: this.hook, abi: darwinFeeHookAbi, functionName: 'claimableRebates', args: [recipient, currency] }); }
  buildHookData(quote: RiskQuote, signature: Hex) { return encodeQuoteHookData(quote, signature); }
  claim(currency: Address) { return writeContract(this.publicClient, this.walletClient, this.hook, darwinFeeHookAbi, 'claim', [currency]); }
  decodeLog(log: { data: Hex; topics: readonly Hex[] }) {
    const event = decodeEventLog({ abi: darwinFeeHookAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]], strict: true });
    if (!['QuoteApplied', 'QuoteRejected', 'RebateAccrued', 'RebateClaimed'].includes(event.eventName)) throw new Error('Not a quote/rebate event');
    return event;
  }
  buildSwap(p: HookSwap) {
    z.bigint().positive().max((1n << 128n) - 1n).parse(p.amountIn); z.bigint().positive().max((1n << 128n) - 1n).parse(p.amountOutMinimum);
    if (p.fee !== 0x800000 || p.hooks.toLowerCase() !== this.hook.toLowerCase() || BigInt(p.currency0) >= BigInt(p.currency1)) throw new Error('Invalid dynamic-fee pool');
    if (!!p.quote !== !!p.signature) throw new Error('Quote and signature must be supplied together');
    const hookData = p.quote && p.signature ? this.buildHookData(p.quote, p.signature) : '0x';
    const swap = encodeAbiParameters([{ type: 'tuple', components: [{ name: 'poolKey', type: 'tuple', components: poolKeyComponents }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }, { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] }], [{ poolKey: p, zeroForOne: p.zeroForOne, amountIn: p.amountIn, amountOutMinimum: p.amountOutMinimum, hookData }]);
    const input = p.zeroForOne ? p.currency0 : p.currency1; const output = p.zeroForOne ? p.currency1 : p.currency0;
    const settle = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [input, p.amountIn]);
    const take = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [output, p.amountOutMinimum]);
    const actions = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], ['0x060c0f', [swap, settle, take]]);
    return { args: [toHex(0x10, { size: 1 }), [actions], p.deadline] as const, value: input.toLowerCase() === zeroAddress ? p.amountIn : 0n };
  }
  async simulateSwap(router: Address, params: HookSwap) {
    if (!this.walletClient.account || !this.walletClient.chain) throw new Error('Wallet account and chain required');
    const block = await this.publicClient.getBlock();
    if (params.deadline <= block.timestamp) throw new Error('Swap deadline expired');
    if (await this.publicClient.getChainId() !== this.walletClient.chain.id) throw new Error('Wallet/RPC chain mismatch');
    const call = this.buildSwap(params);
    return this.publicClient.simulateContract({ address: router, abi: universalRouterAbi, functionName: 'execute', ...call, account: this.walletClient.account, chain: this.walletClient.chain });
  }
  async executeSwap(router: Address, params: HookSwap) {
    const { request } = await this.simulateSwap(router, params);
    const hash = await this.walletClient.writeContract(request);
    if ((await this.publicClient.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error(`Swap reverted: ${hash}`);
    return hash;
  }
}
