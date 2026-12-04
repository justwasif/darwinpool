import { spawnSync } from 'node:child_process';
import { chmod, copyFile, link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaults, generateWallets, walletKeys } from '../lib/wallets.js';
import type { WalletPaths } from '../lib/wallets.js';

let directory: string;
let paths: WalletPaths;
const project = fileURLToPath(new URL('../../', import.meta.url));
const output = async () => parseEnv(await readFile(paths.envPath, 'utf8'));
const publicText = () => readFile(paths.todoPath, 'utf8');
const secretsIn = (env: Record<string, string | undefined>) => Object.entries(env)
  .flatMap(([key, value]) => value && /PRIVATE_KEY|API_KEY|PASSWORD|TOKEN|SECRET|RPC_URL|DATABASE_URL|SUPABASE_URL/.test(key) ? [value] : []);
const hasSecret = (text: string, secrets: string[]) => secrets.some((secret) =>
  text.includes(secret) || (secret.startsWith('0x') && text.includes(secret.slice(2))));

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'darwinpool-wallets-'));
  paths = {
    envPath: join(directory, '.env.local'),
    todoPath: join(directory, 'MORNING_TODO.md'),
    examplePath: join(directory, '.env.example'),
  };
  await writeFile(paths.examplePath, '# Empty example\nSEPOLIA_DEPLOYER_PRIVATE_KEY=\nGEMINI_API_KEY=\n');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

describe('generateWallets', () => {
  it('uses the real empty configuration inventory only through a temporary copy', async () => {
    await copyFile(join(project, '.env.example'), paths.examplePath);
    await generateWallets(paths);
    const env = await output();
    for (const key of walletKeys) expect(Boolean(env[key])).toBe(true);
    expect(hasSecret(await publicText(), secretsIn(env))).toBe(false);
  });

  it('fills trailing empty duplicates without overriding the populated assignment', async () => {
    const key = generatePrivateKey();
    await writeFile(paths.envPath, `SEPOLIA_DEPLOYER_PRIVATE_KEY=${key}\nSEPOLIA_DEPLOYER_PRIVATE_KEY=\n`);
    await generateWallets(paths);
    expect((await output()).SEPOLIA_DEPLOYER_PRIVATE_KEY === key).toBe(true);
  });

  it('creates every required secp256k1 key, public address, random secret and safe default', async () => {
    const result = await generateWallets(paths);
    const env = await output();
    expect(walletKeys).toHaveLength(15);
    for (const key of walletKeys) {
      expect(/^0x[0-9a-f]{64}$/.test(env[key]!)).toBe(true);
      const address = privateKeyToAccount(env[key] as `0x${string}`).address;
      expect(result.addresses[key]).toBe(address);
      const addressKey = key.replace(/_PRIVATE_KEY$/, key.includes('HEDERA') ? '_EVM_ADDRESS' : '_ADDRESS');
      expect(env[addressKey]).toBe(address);
    }
    expect(new Set(walletKeys.map((key) => env[key])).size).toBe(walletKeys.length);
    for (const key of ['ADMIN_API_KEY', 'AGENT_KEYSTORE_PASSWORD']) {
      expect(/^0x[0-9a-f]{64}$/.test(env[key]!)).toBe(true);
    }
    expect(env.ADMIN_API_KEY === env.AGENT_KEYSTORE_PASSWORD).toBe(false);
    for (const [key, value] of Object.entries(defaults)) expect(env[key]).toBe(value);
    expect(await readFile(paths.examplePath, 'utf8')).toBe('# Empty example\nSEPOLIA_DEPLOYER_PRIVATE_KEY=\nGEMINI_API_KEY=\n');
  });

  it('preserves populated keys, comments, ordering, export syntax and custom values', async () => {
    const key = generatePrivateKey();
    const apiKey = `gemini-${generatePrivateKey()}`;
    const existing = `# Keep this order\nexport SEPOLIA_DEPLOYER_PRIVATE_KEY='${key}' # signer\nGEMINI_API_KEY="${apiKey}"\nWEB_PORT=9999\nCUSTOM_VALUE='one # two'\n# end\n`;
    await writeFile(paths.envPath, existing);
    const result = await generateWallets(paths);
    expect((await readFile(paths.envPath, 'utf8')).startsWith(existing)).toBe(true);
    const env = await output();
    expect(env.SEPOLIA_DEPLOYER_PRIVATE_KEY === key).toBe(true);
    expect(env.GEMINI_API_KEY === apiKey).toBe(true);
    expect(env.WEB_PORT).toBe('9999');
    expect(result.addresses.SEPOLIA_DEPLOYER_PRIVATE_KEY).toBe(privateKeyToAccount(key).address);
    expect(hasSecret(await publicText(), [key, apiKey])).toBe(false);
  });

  it('is byte-for-byte idempotent on a second run', async () => {
    const first = await generateWallets(paths);
    const env = await readFile(paths.envPath, 'utf8');
    const todo = await publicText();
    const second = await generateWallets(paths);
    expect((await readFile(paths.envPath, 'utf8')) === env).toBe(true);
    expect(await publicText()).toBe(todo);
    expect(second).toEqual(first);
    expect((await readdir(directory)).sort()).toEqual(['.env.example', '.env.local', 'MORNING_TODO.md']);
  });

  it.each([false, true])('sets 0600 permissions for an existing env file: %s', async (existing) => {
    if (existing) {
      await writeFile(paths.envPath, '# existing\n');
      await chmod(paths.envPath, 0o644);
    }
    await generateWallets(paths);
    expect((await stat(paths.envPath)).mode & 0o777).toBe(0o600);
  });

  it('fills empty quoted assignments and preserves inline comments, CRLF and multiline secrets', async () => {
    const apiKey = `multi-${generatePrivateKey()}\nsecond-line`;
    await writeFile(paths.envPath, `# windows\r\nSEPOLIA_DEPLOYER_PRIVATE_KEY="" # keep me\r\nADMIN_API_KEY= # admin\r\nGEMINI_API_KEY="${apiKey.replace('\n', '\r\n')}"\r\n`);
    await generateWallets(paths);
    const text = await readFile(paths.envPath, 'utf8');
    const env = parseEnv(text);
    expect(text.includes(' # keep me\r\n')).toBe(true);
    expect(text.includes(' # admin\r\n')).toBe(true);
    expect(text.replaceAll('\r\n', '').includes('\n')).toBe(false);
    expect(env.GEMINI_API_KEY === apiKey).toBe(true);
    expect(Boolean(env.SEPOLIA_DEPLOYER_PRIVATE_KEY)).toBe(true);
    expect(hasSecret(await publicText(), [apiKey])).toBe(false);
  });

  it('preserves populated duplicates and fills duplicate empty assignments consistently', async () => {
    const key = generatePrivateKey();
    const existing = `SEPOLIA_DEPLOYER_PRIVATE_KEY=\nSEPOLIA_DEPLOYER_PRIVATE_KEY=${key}\nADMIN_API_KEY=\nADMIN_API_KEY=""\n`;
    await writeFile(paths.envPath, existing);
    await generateWallets(paths);
    const text = await readFile(paths.envPath, 'utf8');
    const env = parseEnv(text);
    expect(env.SEPOLIA_DEPLOYER_PRIVATE_KEY === key).toBe(true);
    expect(text.split('\n').filter((line) => line === `SEPOLIA_DEPLOYER_PRIVATE_KEY=${key}`).length).toBe(2);
    expect(text.split('\n').filter((line) => line === `ADMIN_API_KEY=${env.ADMIN_API_KEY}`).length).toBe(2);
  });

  it('derives optional existing keys, including unprefixed Hedera ECDSA keys, without replacing them', async () => {
    const hederaKey = generatePrivateKey();
    const buyerKey = generatePrivateKey();
    await writeFile(paths.envPath, `HEDERA_TESTNET_PRIVATE_KEY=${hederaKey.slice(2)}\nHEDERA_TESTNET_ACCOUNT_ID=0.0.12345\nX402_BUYER_PRIVATE_KEY=${buyerKey}\n`);
    await generateWallets(paths);
    const env = await output();
    expect(env.HEDERA_TESTNET_PRIVATE_KEY === hederaKey.slice(2)).toBe(true);
    expect(env.HEDERA_TESTNET_EVM_ADDRESS).toBe(privateKeyToAccount(hederaKey).address);
    expect(env.X402_BUYER_ADDRESS).toBe(privateKeyToAccount(buyerKey).address);
    expect(await publicText()).toContain('0.0.12345');
  });

  it('never logs any private key, API key or other credential to stdout/stderr or the public checklist', async () => {
    const apiKey = `private-gemini-${generatePrivateKey()}`;
    const rpc = `https://rpc.invalid/${generatePrivateKey()}`;
    await writeFile(paths.envPath, `GEMINI_API_KEY=${apiKey}\nSEPOLIA_RPC_URL=${rpc}\n`);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await generateWallets(paths);
    const secrets = secretsIn(await output());
    const logged = [...stdout.mock.calls, ...stderr.mock.calls].map(([value]) => String(value)).join('');
    expect(hasSecret(logged, secrets)).toBe(false);
    expect(logged.length).toBe(0);
    expect(hasSecret(await publicText(), secrets)).toBe(false);
  });

  it('lists every required funding address, network, known account ID and faucet', async () => {
    await writeFile(paths.envPath, 'HEDERA_OPERATOR_ACCOUNT_ID=0.0.1001\nHEDERA_TREASURY_ACCOUNT_ID=0.0.1002\nHEDERA_MAINNET_ACCOUNT_ID=0.0.1003\nMOMENTUM_01_HEDERA_ACCOUNT_ID=0.0.1004\nMEANREV_02_HEDERA_ACCOUNT_ID=0.0.1005\nNAIVE_03_HEDERA_ACCOUNT_ID=0.0.1006\n');
    const { addresses } = await generateWallets(paths);
    const todo = await publicText();
    for (const key of walletKeys) expect(todo).toContain(addresses[key]);
    for (let id = 1001; id <= 1006; id++) expect(todo).toContain(`0.0.${id}`);
    for (const phrase of ['Role', 'Network', 'Public Address / Hedera Account ID', 'Suggested Funding', 'Faucet / Portal', 'Ethereum Sepolia', 'Ethereum mainnet', 'Hedera testnet', 'Hedera mainnet', 'https://portal.hedera.com/', 'https://app.ens.domains/', 'alias is not an account ID', 'no Hedera accounts have been created']) expect(todo).toContain(phrase);
  });

  it('lists only boolean credential presence and refreshes it after configuration changes', async () => {
    await generateWallets(paths);
    const credentials = ['GEMINI_API_KEY', 'TAVILY_API_KEY', 'SEPOLIA_RPC_URL', 'MAINNET_RPC_URL', 'ETHERSCAN_API_KEY', 'UNISWAP_API_KEY', 'HEDERA_TESTNET_ACCOUNT_ID', 'HEDERA_MAINNET_ACCOUNT_ID', 'DATABASE_URL / SUPABASE_URL', 'VERCEL_TOKEN', 'NPM_TOKEN'];
    for (const key of credentials) expect(await publicText()).toContain(`- [ ] ${key} — missing`);
    const configured = `gemini-${generatePrivateKey()}`;
    const original = await readFile(paths.envPath, 'utf8');
    await writeFile(paths.envPath, `${original}\nGEMINI_API_KEY=${configured}\nSUPABASE_URL=https://private-project.supabase.co\nHEDERA_TESTNET_ACCOUNT_ID=0.0.1234\n`);
    await generateWallets(paths);
    const todo = await publicText();
    for (const key of ['GEMINI_API_KEY', 'DATABASE_URL / SUPABASE_URL', 'HEDERA_TESTNET_ACCOUNT_ID']) expect(todo).toContain(`- [x] ${key} — configured in .env.local`);
    expect(hasSecret(todo, [configured, 'https://private-project.supabase.co'])).toBe(false);
  });

  it('includes ordered SPEC §10 steps and all demo/submission constraints', async () => {
    await generateWallets(paths);
    const todo = await publicText();
    const steps = ['1. Fund', '2. Create missing API keys/accounts', '3. After publishing packages/client', '4. Record a human-voiced', '5. Submit root FEEDBACK.md'];
    let previous = -1;
    for (const step of steps) {
      expect(todo.indexOf(step)).toBeGreaterThan(previous);
      previous = todo.indexOf(step);
    }
    for (const phrase of ['HBAR/USDC', 'darwinpool.eth', 'Supabase', 'Vercel', 'npm token', 'ETHGlobal Discord', 'non-builder', '3:00–3:30', '720p', 'docs/DEMO.md', 'No TTS', 'no sped-up', 'Uniswap feedback form', 'ETHGlobal: Hedera, ENS, and Uniswap']) expect(todo).toContain(phrase);
  });

  it.each(['invalid-private-key', 'zero-private-key', 'mismatched-address', 'conflicting-duplicates', 'unterminated-quote', 'invalid-account-id'])('fails without changing files or exposing credentials: %s', async (failure) => {
    const key = generatePrivateKey();
    const contents: Record<string, string> = {
      'invalid-private-key': `SEPOLIA_DEPLOYER_PRIVATE_KEY=secret-${key}\n`,
      'zero-private-key': `SEPOLIA_DEPLOYER_PRIVATE_KEY=0x${'0'.repeat(64)}\n`,
      'mismatched-address': `SEPOLIA_DEPLOYER_PRIVATE_KEY=${key}\nSEPOLIA_DEPLOYER_ADDRESS=${privateKeyToAccount(generatePrivateKey()).address}\n`,
      'conflicting-duplicates': `SEPOLIA_DEPLOYER_PRIVATE_KEY=${key}\nSEPOLIA_DEPLOYER_PRIVATE_KEY=${generatePrivateKey()}\n`,
      'unterminated-quote': `GEMINI_API_KEY="secret-${key}\n`,
      'invalid-account-id': `HEDERA_MAINNET_ACCOUNT_ID=private-${key}\n`,
    };
    const original = contents[failure]!;
    await writeFile(paths.envPath, original);
    let message = '';
    try { await generateWallets(paths); } catch (error) { message = String(error); }
    expect(message).toContain('Wallet generation failed');
    expect(hasSecret(message, [key])).toBe(false);
    expect((await readFile(paths.envPath, 'utf8')) === original).toBe(true);
    expect((await readdir(directory)).sort()).toEqual(['.env.example', '.env.local']);
  });

  it('preserves a correct preconfigured public address, including its original case', async () => {
    const key = generatePrivateKey();
    const address = privateKeyToAccount(key).address.toLowerCase();
    await writeFile(paths.envPath, `SEPOLIA_DEPLOYER_PRIVATE_KEY=${key}\nSEPOLIA_DEPLOYER_ADDRESS=${address}\n`);
    await generateWallets(paths);
    expect((await output()).SEPOLIA_DEPLOYER_ADDRESS).toBe(address);
  });

  it.each(['envPath', 'todoPath', 'examplePath'] as const)('refuses symlinks at %s without touching their targets', async (field) => {
    const target = join(directory, 'untouched.txt');
    await writeFile(target, 'do not touch');
    if (field === 'examplePath') await rm(paths.examplePath);
    await symlink(target, paths[field]);
    await expect(generateWallets(paths)).rejects.toThrow('Wallet generation failed');
    expect(await readFile(target, 'utf8')).toBe('do not touch');
  });

  it('refuses hard-linked environment targets', async () => {
    await writeFile(paths.envPath, '# original\n');
    await link(paths.envPath, join(directory, 'linked-env'));
    await expect(generateWallets(paths)).rejects.toThrow('Wallet generation failed');
    expect(await readFile(paths.envPath, 'utf8')).toBe('# original\n');
  });

  it('refuses colliding paths and leaves the example unchanged', async () => {
    const example = await readFile(paths.examplePath, 'utf8');
    await expect(generateWallets({ ...paths, envPath: paths.examplePath })).rejects.toThrow('Wallet generation failed');
    expect(await readFile(paths.examplePath, 'utf8')).toBe(example);
  });

  it('rejects concurrent generators rather than overwriting newly generated keys', async () => {
    const results = await Promise.allSettled([generateWallets(paths), generateWallets(paths)]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
    const snapshot = await readFile(paths.envPath, 'utf8');
    await generateWallets(paths);
    expect((await readFile(paths.envPath, 'utf8')) === snapshot).toBe(true);
  });

  it('never deletes an existing lock owned by another invocation', async () => {
    await writeFile(`${paths.envPath}.lock`, 'existing lock');
    await expect(generateWallets(paths)).rejects.toThrow('Wallet generation failed');
    expect(await readFile(`${paths.envPath}.lock`, 'utf8')).toBe('existing lock');
  });
});

describe('CLI in a temporary project only', () => {
  async function prepareCli() {
    await mkdir(join(directory, 'scripts/lib'), { recursive: true });
    for (const file of ['generate-wallets.ts', 'lib/wallets.ts']) {
      await copyFile(join(project, 'scripts', file), join(directory, 'scripts', file));
    }
    await writeFile(join(directory, 'package.json'), '{"type":"module"}\n');
    await symlink(join(project, 'node_modules'), join(directory, 'node_modules'), 'dir');
  }
  const runCli = () => spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), join(directory, 'scripts/generate-wallets.ts')], { cwd: directory, encoding: 'utf8' });

  it('generates and reruns with zero secret output using the real CLI source', async () => {
    await prepareCli();
    const first = runCli();
    expect(first.status).toBe(0);
    expect(first.stderr.length).toBe(0);
    expect(first.stdout).toContain('Wallet generation complete');
    const snapshot = await readFile(paths.envPath, 'utf8');
    const second = runCli();
    expect(second.status).toBe(0);
    expect((await readFile(paths.envPath, 'utf8')) === snapshot).toBe(true);
    expect(hasSecret(first.stdout + first.stderr + second.stdout + second.stderr + await publicText(), secretsIn(await output()))).toBe(false);
  });

  it('returns a nonzero exit status with a sanitized error on invalid existing input', async () => {
    await prepareCli();
    const secret = generatePrivateKey();
    await writeFile(paths.envPath, `SEPOLIA_DEPLOYER_PRIVATE_KEY=invalid-${secret}\n`);
    const result = runCli();
    expect(result.status).toBe(1);
    expect(result.stdout.length).toBe(0);
    expect(result.stderr).toContain('Wallet generation failed');
    expect(hasSecret(result.stderr, [secret])).toBe(false);
  });
});
