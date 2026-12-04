import { z } from 'zod';
import { encodeAbiParameters, zeroAddress, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import { continuousClearingAuctionAbi, speciationLauncherAbi, strategyShareTokenAbi } from './abis.js';
import { writeContract } from './hookClient.js';

export const auctionParameterComponents = [
  { name: 'currency', type: 'address' }, { name: 'tokensRecipient', type: 'address' }, { name: 'fundsRecipient', type: 'address' },
  { name: 'startBlock', type: 'uint64' }, { name: 'endBlock', type: 'uint64' }, { name: 'claimBlock', type: 'uint64' },
  { name: 'tickSpacing', type: 'uint256' }, { name: 'validationHook', type: 'address' }, { name: 'floorPrice', type: 'uint256' }, { name: 'requiredCurrencyRaised', type: 'uint128' }, { name: 'auctionStepsData', type: 'bytes' },
] as const;
export interface AuctionParameters { currency: Address; tokensRecipient: Address; fundsRecipient: Address; startBlock: bigint; endBlock: bigint; claimBlock: bigint; tickSpacing: bigint; validationHook: Address; floorPrice: bigint; requiredCurrencyRaised: bigint; auctionStepsData: Hex }
export function encodeAuctionParameters(params: AuctionParameters): Hex {
  const uint64 = z.bigint().nonnegative().max((1n << 64n) - 1n);
  [params.startBlock, params.endBlock, params.claimBlock].forEach((v) => uint64.parse(v));
  if (params.startBlock >= params.endBlock || params.claimBlock < params.endBlock || params.tickSpacing <= 0n || params.floorPrice <= 0n) throw new Error('Invalid auction schedule/prices');
  if (params.auctionStepsData === '0x') throw new Error('Auction steps required');
  return encodeAbiParameters([{ type: 'tuple', components: auctionParameterComponents }], [params]);
}
export interface LaunchParams { parentNode: Hex; childNode: Hex; signer: Address; name: string; symbol: string; auctionSupply: bigint; lpSeedSupply: bigint; capitalRecipient: Address; capitalBps: number; tickSpacing: number; ccaConfigData: Hex; salt: Hex }
export class CcaClient {
  constructor(readonly publicClient: PublicClient, readonly walletClient: WalletClient, readonly launcher: Address) {}
  encodeAuctionParameters(params: AuctionParameters) { return encodeAuctionParameters(params); }
  launchSpeciation(params: LaunchParams) { return writeContract(this.publicClient, this.walletClient, this.launcher, speciationLauncherAbi, 'launchSpeciation', [params]); }
  async submitBid(auction: Address, params: { maxPrice: bigint; amount: bigint; owner: Address; prevTickPrice: bigint; hookData?: Hex }) {
    const currency = await this.publicClient.readContract({ address: auction, abi: continuousClearingAuctionAbi, functionName: 'currency' });
    z.bigint().positive().max((1n << 128n) - 1n).parse(params.amount); z.bigint().positive().parse(params.maxPrice);
    return writeContract(this.publicClient, this.walletClient, auction, continuousClearingAuctionAbi, 'submitBid', [params.maxPrice, params.amount, params.owner, params.prevTickPrice, params.hookData ?? '0x'], currency === zeroAddress ? params.amount : 0n);
  }
  checkpoint(auction: Address) { return writeContract(this.publicClient, this.walletClient, auction, continuousClearingAuctionAbi, 'checkpoint', []); }
  exitBid(auction: Address, bidId: bigint) { return writeContract(this.publicClient, this.walletClient, auction, continuousClearingAuctionAbi, 'exitBid', [bidId]); }
  exitPartiallyFilledBid(auction: Address, bidId: bigint, lastFullyFilledCheckpointBlock: bigint, outbidBlock: bigint) { return writeContract(this.publicClient, this.walletClient, auction, continuousClearingAuctionAbi, 'exitPartiallyFilledBid', [bidId, lastFullyFilledCheckpointBlock, outbidBlock]); }
  claimTokens(auction: Address, bidId: bigint) { return writeContract(this.publicClient, this.walletClient, auction, continuousClearingAuctionAbi, 'claimTokens', [bidId]); }
  finalizeSpeciation(childNode: Hex) { return writeContract(this.publicClient, this.walletClient, this.launcher, speciationLauncherAbi, 'finalizeSpeciation', [childNode]); }
  syncRebates(token: Address, currency: Address) { return writeContract(this.publicClient, this.walletClient, token, strategyShareTokenAbi, 'syncRebates', [currency]); }
  claimRebate(token: Address, currency: Address) { return writeContract(this.publicClient, this.walletClient, token, strategyShareTokenAbi, 'claimRebate', [currency]); }
  pendingRebate(token: Address, account: Address, currency: Address) { return this.publicClient.readContract({ address: token, abi: strategyShareTokenAbi, functionName: 'pendingRebate', args: [account, currency] }); }
  async getAuctionState(childNode: Hex) {
    const record = await this.publicClient.readContract({ address: this.launcher, abi: speciationLauncherAbi, functionName: 'speciations', args: [childNode] });
    const auction = record[3];
    if (auction === zeroAddress) throw new Error('Unknown speciation');
    const blockNumber = await this.publicClient.getBlockNumber();
    const read = <N extends 'clearingPrice' | 'isGraduated' | 'currencyRaised' | 'startBlock' | 'endBlock'>(functionName: N) => this.publicClient.readContract({ address: auction, abi: continuousClearingAuctionAbi, functionName, blockNumber });
    const [clearingPrice, isGraduated, currencyRaised, startBlock, endBlock] = await Promise.all([read('clearingPrice'), read('isGraduated'), read('currencyRaised'), read('startBlock'), read('endBlock')]);
    return { auction, shareToken: record[2], clearingPrice, isGraduated, currencyRaised, startBlock, endBlock, finalized: record[9], poolId: record[10], blockNumber };
  }
}
