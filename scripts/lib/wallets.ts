import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';

export interface WalletPaths {
  envPath: string;
  todoPath: string;
  examplePath: string;
}

const agents = ['MOMENTUM_01', 'MEANREV_02', 'NAIVE_03'] as const;

export const walletKeys = [
  'SEPOLIA_DEPLOYER_PRIVATE_KEY', 'SEPOLIA_OPERATOR_PRIVATE_KEY',
  'MAINNET_DEPLOYER_PRIVATE_KEY', 'ENS_OWNER_PRIVATE_KEY',
  'ENS_MIRROR_RELAYER_PRIVATE_KEY',
  ...agents.map((agent) => `${agent}_SEPOLIA_SIGNER_PRIVATE_KEY`),
  'TEST_BUYER_PRIVATE_KEY', 'HEDERA_OPERATOR_PRIVATE_KEY',
  'HEDERA_TREASURY_PRIVATE_KEY', 'HEDERA_MAINNET_PRIVATE_KEY',
  ...agents.map((agent) => `${agent}_HEDERA_PRIVATE_KEY`),
] as const;

export const defaults = {
  HEDERA_NETWORK: 'testnet',
  HEDERA_MIRROR_URL: 'https://testnet.mirrornode.hedera.com',
  WEB_PORT: '3410', X402_GATEWAY_PORT: '3411', INDEXER_PORT: '3412',
  MCP_PORT: '3413', ANVIL_PORT: '8645',
  ENS_ROOT_DOMAIN: 'darwinpool.eth', ENS_FLEET_DOMAIN: 'fleet.darwinpool.eth',
  MOMENTUM_01_ENS_NAME: 'momentum-01.fleet.darwinpool.eth',
  MEANREV_02_ENS_NAME: 'meanrev-02.fleet.darwinpool.eth',
  NAIVE_03_ENS_NAME: 'naive-03.fleet.darwinpool.eth',
  AGENT_KEYSTORE_PATH: './keys/agents.enc.json',
} as const;

interface Entry { key: string; start: number; end: number; value: string }

function parseDocument(text: string) {
  const lines = text.split(/\r?\n/);
  const entries: Entry[] = [];
  const values = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const match = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$/.exec(lines[i]!);
    if (!match) continue;
    const key = match[1]!;
    const start = i;
    const raw = match[2]!;
    const quote = raw[0];
    if (quote === '"' || quote === "'") {
      let tail = raw.slice(1);
      while (!tail.includes(quote)) {
        if (++i >= lines.length) throw new Error('Unterminated environment value.');
        tail = lines[i]!;
      }
    }
    const value = parseEnv(lines.slice(start, i + 1).join('\n'))[key] ?? '';
    if (value && values.get(key) && values.get(key) !== value) {
      throw new Error('Conflicting duplicate environment assignments.');
    }
    if (value || !values.has(key)) values.set(key, value);
    entries.push({ key, start, end: i, value });
  }
  return { lines, entries, values };
}

function renderEnv(text: string, additions: Map<string, string>) {
  const { lines, entries, values } = parseDocument(text);
  for (const entry of entries) {
    const populated = values.get(entry.key);
    if (!entry.value.trim() && populated?.trim()) additions.set(entry.key, populated);
  }
  for (const entry of [...entries].reverse()) {
    const value = additions.get(entry.key);
    if (value === undefined || entry.value.trim()) continue;
    const line = lines[entry.start]!;
    const prefix = /^([ \t]*(?:export[ \t]+)?[A-Za-z_][A-Za-z0-9_]*[ \t]*=[ \t]*)/.exec(line)![1]!;
    const comment = entry.start === entry.end ? /[ \t]+#.*$/.exec(line)?.[0] ?? '' : '';
    lines.splice(entry.start, entry.end - entry.start + 1, `${prefix}${value}${comment}`);
  }
  const present = new Set(entries.map(({ key }) => key));
  const appended = [...additions].filter(([key]) => !present.has(key));
  if (appended.length) {
    if (lines.at(-1) !== '') lines.push('');
    for (const [key, value] of appended) lines.push(`${key}=${value}`);
    lines.push('');
  }
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

async function inspect(path: string) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe file target.');
    return stat;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeTarget(path: string, content: string, secret: boolean) {
  const before = await inspect(path);
  const handle = await open(path, constants.O_WRONLY | constants.O_NOFOLLOW |
    (before ? 0 : constants.O_CREAT | constants.O_EXCL), secret ? 0o600 : 0o644);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (before && (before.ino !== stat.ino || before.dev !== stat.dev))) {
      throw new Error('File target changed during generation.');
    }
    if (secret) await handle.chmod(0o600);
    // Keep plaintext exclusively in envPath: no backup or temporary secret files.
    await handle.writeFile(content, 'utf8');
    await handle.truncate(Buffer.byteLength(content));
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const credentialGroups = [
  ['GEMINI_API_KEY'], ['TAVILY_API_KEY'], ['SEPOLIA_RPC_URL'], ['MAINNET_RPC_URL'],
  ['ETHERSCAN_API_KEY'], ['UNISWAP_API_KEY'], ['HEDERA_TESTNET_ACCOUNT_ID'],
  ['HEDERA_MAINNET_ACCOUNT_ID'], ['DATABASE_URL', 'SUPABASE_URL'], ['VERCEL_TOKEN'], ['NPM_TOKEN'],
];

function morningTodo(addresses: Record<string, Address>, values: Map<string, string>) {
  const rows: string[] = [];
  const row = (role: string, network: string, key: string, funding: string, portal: string, accountKey?: string) => {
    const account = accountKey ? values.get(accountKey) : undefined;
    if (account && !/^0\.0\.\d+$/.test(account)) throw new Error('Invalid Hedera account ID.');
    const address = addresses[key];
    if (!address) throw new Error('Missing public funding address.');
    rows.push(`| ${role} | ${network} | ${address}${account ? ` / ${account}` : ''} | ${funding} | ${portal} |`);
  };
  const sepolia = 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia';
  const hedera = 'https://portal.hedera.com/';
  row('Sepolia deployer', 'Ethereum Sepolia', 'SEPOLIA_DEPLOYER_PRIVATE_KEY', '0.5 test ETH', sepolia);
  row('Sepolia operator', 'Ethereum Sepolia', 'SEPOLIA_OPERATOR_PRIVATE_KEY', '0.1 test ETH', sepolia);
  row('Mainnet deployer', 'Ethereum mainnet', 'MAINNET_DEPLOYER_PRIVATE_KEY', 'Only approved deployment gas; estimate first', 'https://ethereum.org/en/get-eth/');
  row('ENS owner', 'Ethereum mainnet', 'ENS_OWNER_PRIVATE_KEY', 'ETH for name registration/renewal + gas; check live price', 'https://app.ens.domains/');
  row('ENS mirror relayer', 'Ethereum Sepolia', 'ENS_MIRROR_RELAYER_PRIVATE_KEY', '0.05 test ETH if relayer is needed', sepolia);
  for (const agent of agents) row(`${agent} signer`, 'Ethereum Sepolia', `${agent}_SEPOLIA_SIGNER_PRIVATE_KEY`, '0.05 test ETH', sepolia);
  row('Test buyer (builder-funded test traffic only)', 'Hedera testnet', 'TEST_BUYER_PRIVATE_KEY', '10 test HBAR + test USDC; cap spend and exclude from revenue', hedera);
  row('Hedera operator', 'Hedera testnet', 'HEDERA_OPERATOR_PRIVATE_KEY', '100 test HBAR', hedera, 'HEDERA_OPERATOR_ACCOUNT_ID');
  row('Fleet treasury', 'Hedera testnet', 'HEDERA_TREASURY_PRIVATE_KEY', '100 test HBAR + test USDC', hedera, 'HEDERA_TREASURY_ACCOUNT_ID');
  row('Mainnet revenue account', 'Hedera mainnet', 'HEDERA_MAINNET_PRIVATE_KEY', 'Small approved HBAR gas budget + USDC; start only after testnet works', 'https://www.hashpack.app/', 'HEDERA_MAINNET_ACCOUNT_ID');
  for (const agent of agents) row(`${agent} account`, 'Hedera testnet', `${agent}_HEDERA_PRIVATE_KEY`, '25 test HBAR + test USDC', hedera, `${agent}_HEDERA_ACCOUNT_ID`);
  if (addresses.HEDERA_TESTNET_PRIVATE_KEY) row('Existing Hedera testnet account', 'Hedera testnet', 'HEDERA_TESTNET_PRIVATE_KEY', '100 test HBAR', hedera, 'HEDERA_TESTNET_ACCOUNT_ID');
  return [
    '# Morning TODO', '',
    'Public information only. Secrets stay in .env.local. Funding amounts are suggestions, not automatic transfers.',
    'Keys and EVM aliases are generated locally; no Hedera accounts have been created on-chain.',
    'Use the matching ECDSA key when creating a Hedera account. An alias is not an account ID; record returned IDs in .env.local.', '',
    '## Public funding table', '',
    '| Role | Network | Public Address / Hedera Account ID (if known) | Suggested Funding | Faucet / Portal link |',
    '| --- | --- | --- | --- | --- |', ...rows, '',
    '## External credentials (presence only)', '',
    ...credentialGroups.map((keys) => `- [${keys.some((key) => Boolean(values.get(key)?.trim())) ? 'x' : ' '}] ${keys.join(' / ')} — ${keys.some((key) => Boolean(values.get(key)?.trim())) ? 'configured in .env.local' : 'missing'}`), '',
    '## Ordered manual morning steps (SPEC §10)', '',
    '1. Fund the public addresses above: Hedera testnet through https://portal.hedera.com/, Sepolia ETH, Hedera mainnet HBAR/USDC, and mainnet ETH for darwinpool.eth. Verify network and address before sending; mainnet is opt-in after testnet succeeds. Builder-funded buyer calls are test traffic, never real revenue.',
    '2. Create missing API keys/accounts: Hedera portal and ECDSA accounts (save account IDs), Gemini, Tavily, Sepolia/mainnet RPC, Etherscan, Uniswap developer API (https://developers.uniswap.org/), Supabase database/project (https://supabase.com/), Vercel project/token (https://vercel.com/), and npm token (https://www.npmjs.com/). Put credentials only in .env.local; rerun to refresh presence checks.',
    '3. After publishing packages/client, post its install snippet and MCP/endpoint instructions in the ETHGlobal Discord. Ask real non-builder agents/other teams to make paid calls; obtain genuine non-builder counterparties and do not count our own wallets as revenue.',
    '4. Record a human-voiced 3:00–3:30 demo video at 720p or higher, following docs/DEMO.md (to be authored in Phase 8). No TTS and no sped-up footage.',
    '5. Submit root FEEDBACK.md through the Uniswap feedback form, then submit the project and prizes on ETHGlobal: Hedera, ENS, and Uniswap.', '',
  ].join('\n');
}

/** Generates local keys only; never sends transactions or logs configuration. */
export async function generateWallets(paths: WalletPaths): Promise<{ addresses: Record<string, Address> }> {
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  const envPath = resolve(paths.envPath);
  const todoPath = resolve(paths.todoPath);
  const examplePath = resolve(paths.examplePath);
  try {
    if (new Set([envPath, todoPath, examplePath]).size !== 3) throw new Error('Paths must be distinct.');
    await Promise.all([inspect(envPath), inspect(todoPath), inspect(examplePath)]);
    lock = await open(`${envPath}.lock`, 'wx', 0o600);
    const existing = await inspect(envPath);
    const text = await readFile(existing ? envPath : examplePath, 'utf8');
    // Read the public output before replacing it; never use its content as configuration.
    if (await inspect(todoPath)) await readFile(todoPath, 'utf8');
    const { values } = parseDocument(text);
    const additions = new Map<string, string>();
    const setMissing = (key: string, value: () => string) => {
      if (values.get(key)?.trim()) return;
      const generated = value();
      values.set(key, generated);
      additions.set(key, generated);
    };
    for (const key of walletKeys) setMissing(key, generatePrivateKey);
    for (const key of ['ADMIN_API_KEY', 'AGENT_KEYSTORE_PASSWORD']) setMissing(key, () => `0x${randomBytes(32).toString('hex')}`);
    for (const [key, value] of Object.entries(defaults)) setMissing(key, () => value);
    const addresses: Record<string, Address> = {};
    for (const [key, value] of [...values]) {
      if (!key.endsWith('_PRIVATE_KEY') || !value.trim()) continue;
      const normalized = value.startsWith('0x') ? value : `0x${value}`;
      if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) throw new Error('Invalid private key.');
      const address = privateKeyToAccount(normalized as Hex).address;
      addresses[key] = address;
      const addressKey = key.replace(/_PRIVATE_KEY$/, key.includes('HEDERA') ? '_EVM_ADDRESS' : '_ADDRESS');
      const populated = values.get(addressKey)?.trim();
      if (populated && populated.toLowerCase() !== address.toLowerCase()) throw new Error('Configured address does not match its private key.');
      setMissing(addressKey, () => address);
    }
    const todo = morningTodo(addresses, values);
    for (const [key, value] of values) {
      if (value && /PRIVATE_KEY|API_KEY|PASSWORD|TOKEN|SECRET|RPC_URL|DATABASE_URL|SUPABASE_URL/.test(key) && todo.includes(value)) {
        throw new Error('Public checklist would expose a credential.');
      }
    }
    await writeTarget(envPath, renderEnv(text, additions), true);
    await writeTarget(todoPath, todo, false);
    return { addresses };
  } catch {
    // Upstream errors can include input keys, URLs or filesystem content.
    throw new Error('Wallet generation failed. Check paths, file safety, duplicate assignments, private keys, and matching public addresses; no credentials were logged.');
  } finally {
    if (lock) {
      try {
        await lock.close();
        await unlink(`${envPath}.lock`);
      } catch {
        throw new Error('Wallet generation lock cleanup failed; no credentials were logged.');
      }
    }
  }
}
