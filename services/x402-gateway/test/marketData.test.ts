import { describe, expect, it } from 'vitest';
import { buildDataApp, computeMarketSignal } from '../src/live-app.js';

function chart(prices: number[]): typeof fetch {
  const body = {
    coins: {
      'coingecko:ethereum': {
        prices: prices.map((price, i) => ({ timestamp: 1_700_000_000 + i * 3600, price })),
      },
    },
  };
  return (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
}

describe('computeMarketSignal', () => {
  it('derives the signal from the price history instead of fixed values', async () => {
    const calm = await computeMarketSignal(chart(Array.from({ length: 25 }, (_, i) => 3000 + (i % 2) * 3)));
    const crash = await computeMarketSignal(
      chart([...Array.from({ length: 19 }, () => 3000), 2950, 2800, 2700, 2600, 2550, 2500]),
    );
    expect(calm.inputs.samples).toBe(25);
    expect(calm.inputs.drawdownFrom24hHigh).toBeLessThan(0.002);
    expect(crash.inputs.drawdownFrom24hHigh).toBeCloseTo(1 / 6, 4);
    expect(crash.liquidationRiskScore).toBeGreaterThan(calm.liquidationRiskScore);
    expect(crash.volatilityBoost).toBeGreaterThan(0);
    expect(crash.liquidationRiskScore).toBeLessThanOrEqual(1);
  });

  it('refuses to produce a signal from too little history', async () => {
    await expect(computeMarketSignal(chart([3000, 3001]))).rejects.toThrow(/not enough price history/);
  });
});

describe('buildDataApp', () => {
  it('answers an unpaid request with a 402 that pays the given account', async () => {
    const app = buildDataApp('0.0.11739008', chart([1]));
    const res = await app.request('/v1/market-data');
    expect(res.status).toBe(402);
    const body = (await res.json()) as { accepts: Array<{ payTo: string }> };
    expect(body.accepts[0]?.payTo).toBe('0.0.11739008');
  });
});
