import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';
import { fetchIndexerHealth, getGatewayBaseUrl, getIndexerBaseUrl } from '@/lib/api';

export const metadata: Metadata = {
  title: 'DarwinPool — Natural Selection for DeFi Liquidity Agents',
  description:
    'ENSv2 Subtree Fleet + Hedera HCS P&L Ledger + x402 Quote Gateway + Uniswap v4 DarwinFeeHook + CCA Token Launches',
};

const NAV_ITEMS = [
  { href: '/', label: 'Fleet Tree', spec: '§8.1' },
  { href: '/quote', label: 'Buy Quote (x402)', spec: '§8.3' },
  { href: '/hook', label: 'Hook Playground', spec: '§8.4' },
  { href: '/evolution', label: 'Evolution & CCA', spec: '§8.5' },
  { href: '/backtest', label: 'LVR Backtest', spec: '§8.6' },
];

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const health = await fetchIndexerHealth();

  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#060a10] text-slate-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#080d15]/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-4">
              <Link href="/" className="group flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 font-mono text-sm font-bold text-emerald-400 shadow-inner">
                  DP
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold tracking-tight text-white group-hover:text-emerald-300">
                      DARWINPOOL
                    </span>
                    <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                      fleet.darwinpool.eth
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Autonomous v4 Dynamic-Fee Quoting Fleet • ENSv2 + Hedera HCS + x402
                  </p>
                </div>
              </Link>
            </div>

            <nav className="flex flex-wrap items-center gap-1.5">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-md border border-transparent px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800/70 hover:text-white"
                >
                  <span>{item.label}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-slate-500">{item.spec}</span>
                </Link>
              ))}
            </nav>

            <div className="flex items-center gap-2">
              <div
                className={`flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] ${
                  health.ok
                    ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-950/40 text-amber-300'
                }`}
                title={`Indexer: ${getIndexerBaseUrl()} | Gateway: ${getGatewayBaseUrl()}`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    health.ok ? 'animate-pulse bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span>
                  {health.ok
                    ? `LIVE • ${health.network ?? 'Sepolia + Hedera Testnet'}`
                    : 'INDEXER OFFLINE'}
                </span>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>

        <footer className="mt-16 border-t border-slate-800/60 bg-[#070b12] py-6 text-xs text-slate-500">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
            <div className="font-mono">
              DarwinPool Protocol • Zero Hard-Coded Demo Data (SPEC §0.2)
            </div>
            <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
              <span>Indexer: {getIndexerBaseUrl()}</span>
              <span>x402 Gateway: {getGatewayBaseUrl()}</span>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
