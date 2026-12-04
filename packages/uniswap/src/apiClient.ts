import { z } from 'zod';
import { decodeFunctionData, erc20Abi, getAddress, isAddress, isHex, zeroAddress, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';

const address = z.custom<Address>((v) => typeof v === 'string' && isAddress(v));
const amount = z.string().regex(/^[1-9]\d*$/);
export const QuoteRequestSchema = z.object({ type: z.enum(['EXACT_INPUT', 'EXACT_OUTPUT']), amount, tokenInChainId: z.number().int().positive(), tokenOutChainId: z.number().int().positive(), tokenIn: address, tokenOut: address, swapper: address, slippageTolerance: z.number().positive().max(100) }).passthrough();
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>;
const transactionSchema = z.object({ to: address, from: address.optional(), data: z.custom<Hex>((v) => typeof v === 'string' && isHex(v) && v.length % 2 === 0), value: z.union([z.string().regex(/^(0x[\da-f]+|\d+)$/i), z.number().int().nonnegative().safe()]).default('0'), chainId: z.number().int().positive().optional(), gasLimit: z.string().optional() }).passthrough();
export type ApiTransaction = z.infer<typeof transactionSchema>;
export const QuoteResponseSchema = z.object({ routing: z.string().min(1), quote: z.record(z.string(), z.unknown()), permitData: z.unknown().optional() }).passthrough();
export type TradingQuoteResponse = z.infer<typeof QuoteResponseSchema>;
export class UniswapApiError extends Error { constructor(readonly status: number, readonly requestId: string | null, readonly responseBody: string) { super(`Uniswap Trading API HTTP ${status}${requestId ? ` (${requestId})` : ''}: ${responseBody.slice(0, 512)}`); } }
export interface TreasuryBounds { maxSpend: bigint; maxNativeValue: bigint; maxSlippageBps: number; minAmountOut: bigint; allowedRouters: readonly Address[]; allowedSpenders: readonly Address[] }
export class UniswapApiClient {
  constructor(readonly apiKey: string, readonly options: { fetch?: typeof fetch; timeoutMs?: number } = {}) { if (!apiKey.trim()) throw new Error('Uniswap API key required'); }
  private async post(path: string, body: unknown): Promise<unknown> {
    const response = await (this.options.fetch ?? fetch)(`https://trade-api.gateway.uniswap.org/v1/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': this.apiKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000) });
    if (!response.ok) throw new UniswapApiError(response.status, response.headers.get('x-request-id'), await response.text());
    try { return await response.json(); } catch { throw new Error('Uniswap Trading API returned invalid JSON'); }
  }
  async checkApproval(params: { walletAddress: Address; token: Address; amount: string; chainId: number }) {
    address.parse(params.walletAddress); address.parse(params.token); amount.parse(params.amount); z.number().int().positive().parse(params.chainId);
    return z.object({ approval: transactionSchema.nullish(), cancel: transactionSchema.nullish() }).passthrough().parse(await this.post('check_approval', params));
  }
  async getQuote(params: QuoteRequest) { return QuoteResponseSchema.parse(await this.post('quote', QuoteRequestSchema.parse(params))); }
  async buildSwap(quoteResponse: TradingQuoteResponse, signature?: Hex) {
    const q = QuoteResponseSchema.parse(quoteResponse);
    return z.object({ swap: transactionSchema }).passthrough().parse(await this.post('swap', { quote: q.quote, ...(signature ? { signature } : {}) }));
  }
  submitOrder(orderRequest: Record<string, unknown>) { return this.post('order', orderRequest); }
  async rebalanceTreasuryPosition(request: QuoteRequest, bounds: TreasuryBounds, publicClient: PublicClient, wallet: WalletClient) {
    const p = QuoteRequestSchema.parse(request); const account = wallet.account; const chain = wallet.chain;
    if (!account || !chain || account.address.toLowerCase() !== p.swapper.toLowerCase()) throw new Error('Treasury wallet mismatch');
    if (chain.id !== p.tokenInChainId || chain.id !== p.tokenOutChainId || await publicClient.getChainId() !== chain.id) throw new Error('Treasury swaps must be on the connected chain');
    z.number().int().min(1).max(10_000).parse(bounds.maxSlippageBps);
    if (p.type !== 'EXACT_INPUT' || BigInt(p.amount) > bounds.maxSpend || p.slippageTolerance * 100 > bounds.maxSlippageBps || bounds.minAmountOut <= 0n || bounds.maxNativeValue < 0n) throw new Error('Treasury spend/slippage bound exceeded');
    const allowed = (list: readonly Address[], target: Address) => list.some((v) => v.toLowerCase() === target.toLowerCase());
    const validate = (tx: ApiTransaction) => { if ((tx.chainId !== undefined && tx.chainId !== chain.id) || (tx.from && tx.from.toLowerCase() !== account.address.toLowerCase()) || BigInt(tx.value) > bounds.maxNativeValue) throw new Error('Unsafe API transaction'); };
    const send = async (tx: ApiTransaction) => {
      validate(tx); const call = { account, chain, to: getAddress(tx.to), data: tx.data, value: BigInt(tx.value) };
      await publicClient.call(call);
      const hash = await wallet.sendTransaction(call);
      if ((await publicClient.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error(`Treasury transaction reverted: ${hash}`);
      return hash;
    };
    const approval = await this.checkApproval({ walletAddress: p.swapper, token: p.tokenIn, amount: p.amount, chainId: chain.id });
    const approvals: Hex[] = [];
    for (const tx of [approval.cancel, approval.approval]) if (tx) {
      validate(tx);
      if (tx.to.toLowerCase() !== p.tokenIn.toLowerCase() || BigInt(tx.value) !== 0n || p.tokenIn === zeroAddress) throw new Error('Approval token mismatch');
      const decoded = decodeFunctionData({ abi: erc20Abi, data: tx.data });
      if (decoded.functionName !== 'approve') throw new Error('Expected ERC-20 approve');
      const [spender, spend] = decoded.args;
      if (!allowed(bounds.allowedSpenders, spender) || spend > bounds.maxSpend) throw new Error('Approval spend bound exceeded');
      approvals.push(await send(tx));
    }
    const quote = await this.getQuote(p);
    if (quote.routing !== 'CLASSIC') throw new Error('UniswapX route requires explicit order/Permit2 signing; use submitOrder');
    if (quote.permitData) throw new Error('Permit2 signature required; refusing implicit treasury authorization');
    const q = z.object({ input: z.object({ token: address, amount, chainId: z.number().optional() }), output: z.object({ token: address, amount }), slippage: z.number().optional(), swapper: address.optional() }).passthrough().parse(quote.quote);
    if (q.input.token.toLowerCase() !== p.tokenIn.toLowerCase() || q.output.token.toLowerCase() !== p.tokenOut.toLowerCase() || BigInt(q.input.amount) !== BigInt(p.amount) || BigInt(q.input.amount) > bounds.maxSpend || (q.input.chainId !== undefined && q.input.chainId !== chain.id) || (q.swapper && q.swapper.toLowerCase() !== account.address.toLowerCase())) throw new Error('Quote asset/spend mismatch');
    const minimum = BigInt(q.output.amount) * BigInt(10_000 - Math.ceil(p.slippageTolerance * 100)) / 10_000n;
    if (minimum < bounds.minAmountOut || (q.slippage !== undefined && q.slippage * 100 > bounds.maxSlippageBps)) throw new Error('Quote minimum output/slippage bound exceeded');
    const { swap } = await this.buildSwap(quote);
    validate(swap);
    if (!allowed(bounds.allowedRouters, swap.to)) throw new Error('Unapproved swap router');
    if (BigInt(swap.value) !== (p.tokenIn.toLowerCase() === zeroAddress ? BigInt(p.amount) : 0n)) throw new Error('Swap native value mismatch');
    // Verify the actual balance delta during eth_call rather than trusting HTTP quote amounts.
    const before = await publicClient.readContract({ address: p.tokenOut, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
    const txHash = await send(swap);
    const after = await publicClient.readContract({ address: p.tokenOut, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
    if (after - before < bounds.minAmountOut) throw new Error(`Treasury received less than minimum output: ${txHash}`);
    return { approvals, transactionHash: txHash, quote };
  }
  swapTreasuryEarnings(request: QuoteRequest, bounds: TreasuryBounds, publicClient: PublicClient, wallet: WalletClient) { return this.rebalanceTreasuryPosition(request, bounds, publicClient, wallet); }
}
