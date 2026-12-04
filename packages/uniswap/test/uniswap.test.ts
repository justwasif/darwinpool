import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicClient, createWalletClient, custom, decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionData, erc20Abi, zeroAddress, zeroHash, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { decodeQuoteHookData, riskQuoteDomain, signRiskQuote } from '@darwinpool/shared';
import { auctionParameterComponents, CcaClient, darwinFeeHookAbi, DarwinHookClient, encodeAuctionParameters, poolKeyComponents, UniswapApiClient, UniswapApiError, universalRouterAbi, type AuctionParameters, type HookSwap, type LaunchParams, type QuoteRequest, type TreasuryBounds } from '../src/index.js';

const account = privateKeyToAccount(`0x${'01'.repeat(32)}`);
const tokenIn = '0x1111111111111111111111111111111111111111' as const;
const tokenOut = '0x2222222222222222222222222222222222222222' as const;
const hook = '0x3333333333333333333333333333333333333333' as const;
const fleet = '0x4444444444444444444444444444444444444444' as const;
const router = '0x5555555555555555555555555555555555555555' as const;
const auction = '0x6666666666666666666666666666666666666666' as const;
const launcher = '0x7777777777777777777777777777777777777777' as const;
const spender = '0x8888888888888888888888888888888888888888' as const;
const hash = `0x${'ab'.repeat(32)}` as Hex;
const childNode = `0x${'cd'.repeat(32)}` as Hex;
const quote = { agentNode: hash, poolId: childNode, toxicityBps: 2500n, expectedSlippageBps: 12n, volatility1hBps: 340n, recommendedFeePips: 4500, validUntil: 1_800_000_000n, reasoningHash: zeroHash };
const swap: HookSwap = { currency0: tokenIn, currency1: tokenOut, fee: 0x800000, tickSpacing: 60, hooks: hook, zeroForOne: true, amountIn: 100n, amountOutMinimum: 90n, deadline: 2000n };

function clients() {
  const rpc = vi.fn().mockRejectedValue(new Error('Unexpected network request'));
  const publicClient = createPublicClient({ chain: sepolia, transport: custom({ request: rpc }) });
  const wallet = createWalletClient({ chain: sepolia, account, transport: custom({ request: rpc }) });
  const chainId = vi.spyOn(publicClient, 'getChainId').mockResolvedValue(sepolia.id);
  const read = vi.spyOn(publicClient, 'readContract');
  const block = vi.spyOn(publicClient, 'getBlock').mockResolvedValue({ timestamp: 1000n } as never);
  const request = { address: router, functionName: 'execute' };
  const simulate = vi.spyOn(publicClient, 'simulateContract').mockResolvedValue({ request } as never);
  const write = vi.spyOn(wallet, 'writeContract').mockResolvedValue(hash);
  const send = vi.spyOn(wallet, 'sendTransaction').mockResolvedValue(hash);
  const call = vi.spyOn(publicClient, 'call').mockResolvedValue({ data: '0x' });
  const wait = vi.spyOn(publicClient, 'waitForTransactionReceipt').mockResolvedValue({ status: 'success' } as never);
  return { publicClient, wallet, chainId, read, block, simulate, write, send, call, wait, request, rpc };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('DarwinHookClient', () => {
  function setup() { const c = clients(); return { ...c, client: new DarwinHookClient(c.publicClient, c.wallet, hook, fleet) }; }
  it('encodes a signed risk quote into exactly 416 bytes', async () => {
    const c = setup(); const signature = await signRiskQuote(quote, account, riskQuoteDomain(sepolia.id, hook));
    const data = c.client.buildHookData(quote, signature);
    expect((data.length - 2) / 2).toBe(416);
    expect(decodeQuoteHookData(data)).toEqual({ quote, signature });
    expect(() => c.client.buildHookData(quote, '0x')).toThrow();
  });
  it.each([true, false])('encodes Universal Router V4 swap, settle and take actions (zeroForOne=%s)', async (zeroForOne) => {
    const c = setup(); const signature = await signRiskQuote(quote, account, riskQuoteDomain(sepolia.id, hook));
    const p = { ...swap, zeroForOne, quote, signature }; const built = c.client.buildSwap(p);
    const calldata = encodeFunctionData({ abi: universalRouterAbi, functionName: 'execute', args: built.args });
    expect(decodeFunctionData({ abi: universalRouterAbi, data: calldata })).toEqual({ functionName: 'execute', args: built.args });
    expect(built.args[0]).toBe('0x10'); expect(built.args[2]).toBe(p.deadline); expect(built.value).toBe(0n);
    const [actions, inputs] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], built.args[1][0]!);
    expect(actions).toBe('0x060c0f'); expect(inputs).toHaveLength(3);
    const [encodedSwap] = decodeAbiParameters([{ type: 'tuple', components: [{ name: 'poolKey', type: 'tuple', components: poolKeyComponents }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }, { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] }], inputs[0]!);
    expect(encodedSwap).toEqual({ poolKey: { currency0: tokenIn, currency1: tokenOut, fee: 0x800000, tickSpacing: 60, hooks: hook }, zeroForOne, amountIn: 100n, amountOutMinimum: 90n, hookData: c.client.buildHookData(quote, signature) });
    expect(decodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], inputs[1]!)).toEqual([zeroForOne ? tokenIn : tokenOut, 100n]);
    expect(decodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], inputs[2]!)).toEqual([zeroForOne ? tokenOut : tokenIn, 90n]);
  });
  it('uses ETH value only for native input and permits swaps without a quote', () => {
    const c = setup();
    expect(c.client.buildSwap({ ...swap, currency0: zeroAddress }).value).toBe(100n);
    expect(c.client.buildSwap({ ...swap, currency0: zeroAddress, zeroForOne: false }).value).toBe(0n);
    const built = c.client.buildSwap(swap);
    const [, inputs] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], built.args[1][0]!);
    expect(inputs[0]).toContain('0'.repeat(64));
  });
  it.each([
    { amountIn: 0n }, { amountIn: -1n }, { amountIn: 1n << 128n }, { amountOutMinimum: 0n }, { amountOutMinimum: 1n << 128n },
    { fee: 3000 }, { hooks: fleet }, { currency0: tokenOut, currency1: tokenIn }, { currency1: tokenIn }, { quote }, { signature: '0x1234' as Hex },
  ])('rejects invalid swap parameters %o', (patch) => expect(() => setup().client.buildSwap({ ...swap, ...patch })).toThrow());
  it.each([
    { eventName: 'QuoteApplied', args: { agentNode: hash, poolId: childNode, feePips: 4500, toxicityBps: 2500n }, data: encodeAbiParameters([{ type: 'uint24' }, { type: 'uint256' }], [4500, 2500n]) },
    { eventName: 'QuoteRejected', args: { signer: account.address, reason: 2 }, data: encodeAbiParameters([{ type: 'uint8' }], [2]) },
    { eventName: 'RebateAccrued', args: { agentNode: hash, recipient: account.address, currency: tokenIn, amount: 10n }, data: encodeAbiParameters([{ type: 'uint256' }], [10n]) },
    { eventName: 'RebateClaimed', args: { recipient: account.address, currency: tokenIn, amount: 10n }, data: encodeAbiParameters([{ type: 'uint256' }], [10n]) },
  ] as const)('decodes $eventName indexed and non-indexed fields', ({ eventName, args, data }) => {
    const topics = encodeEventTopics({ abi: darwinFeeHookAbi, eventName, args } as never);
    expect(setup().client.decodeLog({ topics: topics as Hex[], data })).toMatchObject({ eventName, args });
  });
  it('rejects unrelated and malformed event logs', () => {
    const c = setup();
    const topics = encodeEventTopics({ abi: darwinFeeHookAbi, eventName: 'RebateBpsSet' });
    expect(() => c.client.decodeLog({ topics, data: encodeAbiParameters([{ type: 'uint16' }], [100]) })).toThrow('Not a quote/rebate event');
    expect(() => c.client.decodeLog({ topics: [zeroHash], data: '0x' })).toThrow();
    expect(() => c.client.decodeLog({ topics: encodeEventTopics({ abi: darwinFeeHookAbi, eventName: 'QuoteRejected', args: { signer: account.address } }), data: '0x' })).toThrow();
  });
  it('reads fleet status, quote eligibility, rebate recipient, bps and claimable balance', async () => {
    const c = setup(); c.read.mockResolvedValueOnce([account.address, true]).mockResolvedValueOnce(true).mockResolvedValueOnce(account.address).mockResolvedValueOnce(100).mockResolvedValueOnce(25n);
    expect(await c.client.getAgentStatus(hash)).toEqual([account.address, true]);
    expect(await c.client.isAgentQuoteEligible(hash, account.address)).toBe(true);
    expect(await c.client.rebateRecipient(hash)).toBe(account.address);
    expect(await c.client.rebateBps()).toBe(100);
    expect(await c.client.claimableRebates(account.address, tokenIn)).toBe(25n);
    expect(c.read.mock.calls.map(([v]) => [v.address, v.functionName, v.args])).toEqual([[fleet, 'agents', [hash]], [fleet, 'isAgentQuoteEligible', [hash, account.address]], [fleet, 'rebateRecipient', [hash]], [hook, 'rebateBps', undefined], [hook, 'claimableRebates', [account.address, tokenIn]]]);
  });
  it('simulates before execution and waits for a successful swap receipt', async () => {
    const c = setup();
    expect(await c.client.simulateSwap(router, swap)).toEqual({ request: c.request });
    expect(c.write).not.toHaveBeenCalled();
    expect(c.simulate).toHaveBeenCalledWith(expect.objectContaining({ address: router, abi: universalRouterAbi, functionName: 'execute', ...c.client.buildSwap(swap), account, chain: sepolia }));
    expect(await c.client.executeSwap(router, swap)).toBe(hash);
    expect(c.write).toHaveBeenCalledWith(c.request); expect(c.wait).toHaveBeenCalledWith({ hash });
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it.each(['expired', 'deadline boundary', 'chain', 'simulation', 'receipt'])('rejects %s swaps', async (failure) => {
    const c = setup();
    if (failure === 'chain') c.chainId.mockResolvedValue(1);
    if (failure === 'simulation') c.simulate.mockRejectedValue(new Error('Simulation failed'));
    if (failure === 'receipt') c.wait.mockResolvedValue({ status: 'reverted' } as never);
    await expect(c.client.executeSwap(router, { ...swap, deadline: failure === 'expired' ? 999n : failure === 'deadline boundary' ? 1000n : 2000n })).rejects.toThrow(failure.startsWith('deadline') || failure === 'expired' ? 'deadline expired' : failure === 'chain' ? 'chain mismatch' : failure === 'simulation' ? 'Simulation failed' : 'Swap reverted');
    if (failure !== 'receipt') expect(c.write).not.toHaveBeenCalled();
  });
  it('claims currency rebates and rejects reverted claims', async () => {
    const c = setup(); expect(await c.client.claim(tokenIn)).toBe(hash);
    expect(c.simulate).toHaveBeenCalledWith(expect.objectContaining({ address: hook, functionName: 'claim', args: [tokenIn] }));
    c.wait.mockResolvedValue({ status: 'reverted' } as never);
    await expect(c.client.claim(tokenIn)).rejects.toThrow('Transaction reverted');
  });
});

const quoteRequest: QuoteRequest = { type: 'EXACT_INPUT', amount: '100', tokenInChainId: sepolia.id, tokenOutChainId: sepolia.id, tokenIn, tokenOut, swapper: account.address, slippageTolerance: 1 };
function apiFixture() {
  const c = clients();
  const approval = { to: tokenIn, from: account.address, chainId: sepolia.id, value: '0', data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, 100n] }) };
  const cancel = { ...approval, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, 0n] }) };
  const responses = {
    check_approval: { approval: null as typeof approval | null, cancel: null as typeof cancel | null },
    quote: { routing: 'CLASSIC', quote: { input: { token: tokenIn, amount: '100', chainId: sepolia.id }, output: { token: tokenOut, amount: '200' }, slippage: 1, swapper: account.address }, permitData: undefined as unknown },
    swap: { swap: { to: router, from: account.address, chainId: sepolia.id, value: '0', data: '0x1234' } },
    order: { orderId: 'order-1' },
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const key = String(url).split('/').at(-1)! as keyof typeof responses;
    if (!(key in responses)) throw new Error(`Unexpected endpoint ${key}`);
    return Response.json(responses[key]);
  });
  const client = new UniswapApiClient('unit-test-api-key', { fetch: fetcher });
  const bounds: TreasuryBounds = { maxSpend: 100n, maxNativeValue: 0n, maxSlippageBps: 100, minAmountOut: 198n, allowedRouters: [router], allowedSpenders: [spender] };
  c.read.mockResolvedValueOnce(1000n).mockResolvedValueOnce(1198n);
  return { ...c, client, fetcher, responses, approval, cancel, bounds };
}

describe('UniswapApiClient HTTP contract', () => {
  it('posts approval, quote, swap and order requests with the API key and expected bodies', async () => {
    const c = apiFixture(); const approval = { walletAddress: account.address, token: tokenIn, amount: '100', chainId: sepolia.id };
    expect(await c.client.checkApproval(approval)).toEqual({ approval: null, cancel: null });
    expect(await c.client.getQuote(quoteRequest)).toEqual(JSON.parse(JSON.stringify(c.responses.quote)));
    expect(await c.client.buildSwap(c.responses.quote, '0x1234')).toEqual(c.responses.swap);
    expect(await c.client.submitOrder({ signature: '0x5678', quote: 'order' })).toEqual({ orderId: 'order-1' });
    expect(c.fetcher.mock.calls.map(([url, init]) => [url, JSON.parse(init!.body as string)])).toEqual([
      ['https://trade-api.gateway.uniswap.org/v1/check_approval', approval],
      ['https://trade-api.gateway.uniswap.org/v1/quote', quoteRequest],
      ['https://trade-api.gateway.uniswap.org/v1/swap', { quote: c.responses.quote.quote, signature: '0x1234' }],
      ['https://trade-api.gateway.uniswap.org/v1/order', { signature: '0x5678', quote: 'order' }],
    ]);
    for (const [, init] of c.fetcher.mock.calls) expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': 'unit-test-api-key' }, signal: expect.any(AbortSignal) });
    await c.client.buildSwap(c.responses.quote);
    expect(JSON.parse(c.fetcher.mock.lastCall![1]!.body as string)).not.toHaveProperty('signature');
  });
  it.each(['checkApproval', 'getQuote', 'buildSwap', 'submitOrder'] as const)('exposes HTTP status, request ID and body from %s errors', async (method) => {
    const c = apiFixture(); c.fetcher.mockResolvedValue(new Response('rate limited', { status: 429, headers: { 'x-request-id': 'req-123' } }));
    const operation = () => method === 'checkApproval' ? c.client.checkApproval({ walletAddress: account.address, token: tokenIn, amount: '100', chainId: sepolia.id }) : method === 'getQuote' ? c.client.getQuote(quoteRequest) : method === 'buildSwap' ? c.client.buildSwap(c.responses.quote) : c.client.submitOrder({});
    await expect(operation()).rejects.toMatchObject({ name: 'Error', status: 429, requestId: 'req-123', responseBody: 'rate limited' });
    c.fetcher.mockResolvedValue(new Response('no key', { status: 401 }));
    await expect(operation()).rejects.toBeInstanceOf(UniswapApiError);
  });
  it('rejects invalid JSON, invalid response schemas, and propagates transport failure', async () => {
    const c = apiFixture(); c.fetcher.mockResolvedValueOnce(new Response('not json', { status: 200 }));
    await expect(c.client.getQuote(quoteRequest)).rejects.toThrow('invalid JSON');
    c.fetcher.mockResolvedValueOnce(Response.json({ routing: '' }));
    await expect(c.client.getQuote(quoteRequest)).rejects.toThrow();
    c.fetcher.mockRejectedValueOnce(new Error('Network unavailable'));
    await expect(c.client.submitOrder({})).rejects.toThrow('Network unavailable');
  });
  it('validates keys and inputs before fetching', async () => {
    expect(() => new UniswapApiClient('  ')).toThrow('API key required');
    const c = apiFixture();
    await expect(c.client.getQuote({ ...quoteRequest, amount: '0' })).rejects.toThrow();
    await expect(c.client.getQuote({ ...quoteRequest, slippageTolerance: 101 })).rejects.toThrow();
    await expect(c.client.checkApproval({ walletAddress: account.address, token: tokenIn, amount: '-1', chainId: sepolia.id })).rejects.toThrow();
    await expect(c.client.buildSwap({ routing: '', quote: {} })).rejects.toThrow();
    expect(c.fetcher).not.toHaveBeenCalled();
  });
});

describe('treasury rebalance guardrails', () => {
  it('simulates and confirms approval reset, approval and swap at exact spend/slippage/output bounds', async () => {
    const c = apiFixture(); c.responses.check_approval = { cancel: c.cancel, approval: c.approval };
    const result = await c.client.rebalanceTreasuryPosition(quoteRequest, c.bounds, c.publicClient, c.wallet);
    expect(result).toMatchObject({ approvals: [hash, hash], transactionHash: hash, quote: { routing: 'CLASSIC' } });
    expect(c.send.mock.calls.map(([v]) => [v.to, v.data, v.value])).toEqual([[tokenIn, c.cancel.data, 0n], [tokenIn, c.approval.data, 0n], [router, '0x1234', 0n]]);
    expect(c.call).toHaveBeenCalledTimes(3); expect(c.wait).toHaveBeenCalledTimes(3);
    expect(c.read.mock.calls.map(([v]) => [v.address, v.functionName, v.args])).toEqual([[tokenOut, 'balanceOf', [account.address]], [tokenOut, 'balanceOf', [account.address]]]);
    expect(c.call.mock.invocationCallOrder[0]).toBeLessThan(c.send.mock.invocationCallOrder[0]!);
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it('supports a swap requiring no approval via swapTreasuryEarnings', async () => {
    const c = apiFixture();
    expect(await c.client.swapTreasuryEarnings(quoteRequest, c.bounds, c.publicClient, c.wallet)).toMatchObject({ approvals: [], transactionHash: hash });
    expect(c.send).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['spend', { amount: '101' }, {}, 'spend/slippage'], ['slippage', { slippageTolerance: 1.01 }, {}, 'spend/slippage'],
    ['exact output', { type: 'EXACT_OUTPUT' }, {}, 'spend/slippage'], ['zero output', {}, { minAmountOut: 0n }, 'spend/slippage'],
    ['negative native cap', {}, { maxNativeValue: -1n }, 'spend/slippage'], ['wallet', { swapper: tokenOut }, {}, 'wallet mismatch'],
    ['cross chain', { tokenOutChainId: 1 }, {}, 'connected chain'],
  ])('rejects %s before requesting authorization', async (_label, patch, bounds, message) => {
    const c = apiFixture();
    await expect(c.client.rebalanceTreasuryPosition({ ...quoteRequest, ...patch } as QuoteRequest, { ...c.bounds, ...bounds }, c.publicClient, c.wallet)).rejects.toThrow(message as string);
    expect(c.fetcher).not.toHaveBeenCalled(); expect(c.send).not.toHaveBeenCalled();
  });
  it.each(['spender', 'amount', 'token', 'native value', 'wrong function', 'chain', 'from'])('rejects unsafe approval %s', async (failure) => {
    const c = apiFixture(); const approval = { ...c.approval };
    if (failure === 'spender') c.bounds.allowedSpenders = [];
    if (failure === 'amount') approval.data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, 101n] });
    if (failure === 'token') approval.to = tokenOut as typeof tokenIn;
    if (failure === 'native value') approval.value = '1';
    if (failure === 'wrong function') approval.data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [spender, 100n] });
    if (failure === 'chain') approval.chainId = 1;
    if (failure === 'from') approval.from = tokenOut;
    c.responses.check_approval.approval = approval;
    await expect(c.client.rebalanceTreasuryPosition(quoteRequest, c.bounds, c.publicClient, c.wallet)).rejects.toThrow(failure === 'spender' || failure === 'amount' ? 'Approval spend bound' : failure === 'token' ? 'Approval token mismatch' : failure === 'wrong function' ? 'Expected ERC-20 approve' : 'Unsafe API transaction');
    expect(c.send).not.toHaveBeenCalled();
  });
  it.each(['routing', 'permit', 'input token', 'output token', 'input amount', 'input chain', 'swapper', 'minimum', 'quote slippage', 'router', 'native value', 'transaction chain', 'transaction from'])('rejects unsafe quote/swap %s', async (failure) => {
    const c = apiFixture();
    if (failure === 'routing') c.responses.quote.routing = 'DUTCH_V2';
    if (failure === 'permit') c.responses.quote.permitData = { domain: {} };
    if (failure === 'input token') c.responses.quote.quote.input.token = tokenOut as typeof tokenIn;
    if (failure === 'output token') c.responses.quote.quote.output.token = tokenIn as typeof tokenOut;
    if (failure === 'input amount') c.responses.quote.quote.input.amount = '101';
    if (failure === 'input chain') c.responses.quote.quote.input.chainId = 1;
    if (failure === 'swapper') c.responses.quote.quote.swapper = tokenOut;
    if (failure === 'minimum') c.responses.quote.quote.output.amount = '199';
    if (failure === 'quote slippage') c.responses.quote.quote.slippage = 1.01;
    if (failure === 'router') c.bounds.allowedRouters = [];
    if (failure === 'native value') { c.responses.swap.swap.value = '1'; c.bounds.maxNativeValue = 1n; }
    if (failure === 'transaction chain') c.responses.swap.swap.chainId = 1;
    if (failure === 'transaction from') c.responses.swap.swap.from = tokenOut;
    const message = failure === 'routing' ? 'UniswapX route' : failure === 'permit' ? 'Permit2 signature required' : ['input token', 'output token', 'input amount', 'input chain', 'swapper'].includes(failure) ? 'Quote asset/spend mismatch' : ['minimum', 'quote slippage'].includes(failure) ? 'minimum output/slippage' : failure === 'router' ? 'Unapproved swap router' : failure === 'native value' ? 'Swap native value mismatch' : 'Unsafe API transaction';
    await expect(c.client.rebalanceTreasuryPosition(quoteRequest, c.bounds, c.publicClient, c.wallet)).rejects.toThrow(message);
    expect(c.send).not.toHaveBeenCalled();
  });
  it('rejects insufficient actual output even when the quote promises enough', async () => {
    const c = apiFixture(); c.read.mockReset().mockResolvedValueOnce(1000n).mockResolvedValueOnce(1197n);
    await expect(c.client.rebalanceTreasuryPosition(quoteRequest, c.bounds, c.publicClient, c.wallet)).rejects.toThrow(`Treasury received less than minimum output: ${hash}`);
    expect(c.send).toHaveBeenCalledTimes(1);
  });
  it.each(['simulation', 'reverted'])('propagates %s treasury failures', async (failure) => {
    const c = apiFixture();
    if (failure === 'simulation') c.call.mockRejectedValue(new Error('Simulation failed'));
    else c.wait.mockResolvedValue({ status: 'reverted' } as never);
    await expect(c.client.rebalanceTreasuryPosition(quoteRequest, c.bounds, c.publicClient, c.wallet)).rejects.toThrow(failure === 'simulation' ? 'Simulation failed' : 'Treasury transaction reverted');
    if (failure === 'simulation') expect(c.send).not.toHaveBeenCalled();
  });
});

const auctionParameters: AuctionParameters = { currency: zeroAddress, tokensRecipient: account.address, fundsRecipient: tokenIn, startBlock: 10n, endBlock: 20n, claimBlock: 21n, tickSpacing: 100n, validationHook: zeroAddress, floorPrice: 1000n, requiredCurrencyRaised: 100n, auctionStepsData: '0x1234' };
const launch: LaunchParams = { parentNode: hash, childNode, signer: account.address, name: 'Alpha Strategy', symbol: 'ALPHA', auctionSupply: 1000n, lpSeedSupply: 100n, capitalRecipient: account.address, capitalBps: 8000, tickSpacing: 60, ccaConfigData: encodeAuctionParameters(auctionParameters), salt: zeroHash };

describe('CcaClient auction parameters', () => {
  it('round-trips all auction fields as the Solidity tuple', () => {
    const encoded = encodeAuctionParameters(auctionParameters);
    expect(decodeAbiParameters([{ type: 'tuple', components: auctionParameterComponents }], encoded)).toEqual([auctionParameters]);
    const c = clients();
    expect(new CcaClient(c.publicClient, c.wallet, launcher).encodeAuctionParameters(auctionParameters)).toBe(encoded);
    expect(() => encodeAuctionParameters({ ...auctionParameters, claimBlock: auctionParameters.endBlock })).not.toThrow();
  });
  it.each([
    { startBlock: -1n }, { startBlock: 1n << 64n }, { endBlock: 1n << 64n }, { claimBlock: 1n << 64n },
    { startBlock: 20n }, { endBlock: 9n }, { claimBlock: 19n }, { tickSpacing: 0n }, { tickSpacing: -1n },
    { floorPrice: 0n }, { floorPrice: -1n }, { requiredCurrencyRaised: 1n << 128n }, { auctionStepsData: '0x' as Hex },
  ])('rejects invalid parameters %o', (patch) => expect(() => encodeAuctionParameters({ ...auctionParameters, ...patch })).toThrow());
});

describe('CcaClient lifecycle', () => {
  function setup() { const c = clients(); return { ...c, client: new CcaClient(c.publicClient, c.wallet, launcher) }; }
  it('simulates, submits and confirms speciation launch', async () => {
    const c = setup(); expect(await c.client.launchSpeciation(launch)).toBe(hash);
    expect(c.simulate).toHaveBeenCalledWith(expect.objectContaining({ address: launcher, functionName: 'launchSpeciation', args: [launch], value: 0n }));
    expect(c.write).toHaveBeenCalledWith(c.request); expect(c.wait).toHaveBeenCalledWith({ hash });
  });
  it.each([zeroAddress, tokenIn])('submits bids with correct native value for currency %s', async (currency) => {
    const c = setup(); c.read.mockResolvedValue(currency);
    const params = { maxPrice: 2000n, amount: 100n, owner: account.address, prevTickPrice: 1000n };
    expect(await c.client.submitBid(auction, params)).toBe(hash);
    expect(c.read).toHaveBeenCalledWith(expect.objectContaining({ address: auction, functionName: 'currency' }));
    expect(c.simulate).toHaveBeenCalledWith(expect.objectContaining({ address: auction, functionName: 'submitBid', args: [2000n, 100n, account.address, 1000n, '0x'], value: currency === zeroAddress ? 100n : 0n }));
    await c.client.submitBid(auction, { ...params, hookData: '0x1234' });
    expect(c.simulate.mock.lastCall![0].args?.[4]).toBe('0x1234');
  });
  it.each([{ amount: 0n }, { amount: -1n }, { amount: 1n << 128n }, { maxPrice: 0n }, { maxPrice: -1n }])('rejects invalid bid %o', async (patch) => {
    const c = setup(); c.read.mockResolvedValue(zeroAddress);
    await expect(c.client.submitBid(auction, { maxPrice: 2000n, amount: 100n, owner: account.address, prevTickPrice: 1000n, ...patch })).rejects.toThrow();
    expect(c.write).not.toHaveBeenCalled();
  });
  it('checkpoints, exits bids, claims tokens, finalizes and syncs/claims rebates using the correct contracts', async () => {
    const c = setup();
    const hashes = await Promise.all([c.client.checkpoint(auction), c.client.exitBid(auction, 7n), c.client.exitPartiallyFilledBid(auction, 8n, 10n, 11n), c.client.claimTokens(auction, 7n), c.client.finalizeSpeciation(childNode), c.client.syncRebates(tokenOut, tokenIn), c.client.claimRebate(tokenOut, tokenIn)]);
    expect(hashes).toEqual(Array(7).fill(hash));
    expect(c.simulate.mock.calls.map(([v]) => [v.address, v.functionName, v.args, v.value])).toEqual([
      [auction, 'checkpoint', [], 0n], [auction, 'exitBid', [7n], 0n], [auction, 'exitPartiallyFilledBid', [8n, 10n, 11n], 0n],
      [auction, 'claimTokens', [7n], 0n], [launcher, 'finalizeSpeciation', [childNode], 0n], [tokenOut, 'syncRebates', [tokenIn], 0n], [tokenOut, 'claimRebate', [tokenIn], 0n],
    ]);
    expect(c.write).toHaveBeenCalledTimes(7); expect(c.wait).toHaveBeenCalledTimes(7);
  });
  it('reads pending rebates for an account/currency pair', async () => {
    const c = setup(); c.read.mockResolvedValue(42n);
    expect(await c.client.pendingRebate(tokenOut, account.address, tokenIn)).toBe(42n);
    expect(c.read).toHaveBeenCalledWith(expect.objectContaining({ address: tokenOut, functionName: 'pendingRebate', args: [account.address, tokenIn] }));
  });
  it.each(['chain', 'simulation', 'receipt'])('rejects %s write failures', async (failure) => {
    const c = setup();
    if (failure === 'chain') c.chainId.mockResolvedValue(1);
    if (failure === 'simulation') c.simulate.mockRejectedValue(new Error('Simulation failed'));
    if (failure === 'receipt') c.wait.mockResolvedValue({ status: 'reverted' } as never);
    await expect(c.client.finalizeSpeciation(childNode)).rejects.toThrow(failure === 'chain' ? 'chain mismatch' : failure === 'simulation' ? 'Simulation failed' : 'Transaction reverted');
    if (failure !== 'receipt') expect(c.write).not.toHaveBeenCalled();
  });
  it('reads a consistent auction snapshot pinned to a single block', async () => {
    const c = setup(); const blockNumber = vi.spyOn(c.publicClient, 'getBlockNumber').mockResolvedValue(123n);
    const values = { clearingPrice: 1500n, isGraduated: true, currencyRaised: 200n, startBlock: 10n, endBlock: 20n };
    c.read.mockImplementation(async ({ functionName }) => functionName === 'speciations' ? [hash, childNode, tokenOut, auction, zeroAddress, account.address, 100n, 8000, 60, true, hash] : values[functionName as keyof typeof values]);
    expect(await c.client.getAuctionState(childNode)).toEqual({ auction, shareToken: tokenOut, ...values, finalized: true, poolId: hash, blockNumber: 123n });
    expect(blockNumber).toHaveBeenCalledTimes(1);
    expect(c.read.mock.calls[0]![0]).toMatchObject({ address: launcher, functionName: 'speciations', args: [childNode] });
    for (const [call] of c.read.mock.calls.slice(1)) expect(call).toMatchObject({ address: auction, blockNumber: 123n });
    expect(c.read.mock.calls.slice(1).map(([v]) => v.functionName)).toEqual(Object.keys(values));
  });
  it('rejects unknown speciations before reading auction state', async () => {
    const c = setup(); const blockNumber = vi.spyOn(c.publicClient, 'getBlockNumber');
    c.read.mockResolvedValue([hash, childNode, tokenOut, zeroAddress]);
    await expect(c.client.getAuctionState(childNode)).rejects.toThrow('Unknown speciation');
    expect(blockNumber).not.toHaveBeenCalled(); expect(c.read).toHaveBeenCalledTimes(1);
  });
});
