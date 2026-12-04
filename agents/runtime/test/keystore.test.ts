import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentKeystore } from '../src/keystore.js';

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe('AgentKeystore', () => {
  it('generates, encrypts with AES-256-GCM/scrypt, writes 0600 and round-trips keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dp-ks-')); dirs.push(dir);
    const file = join(dir, 'sub', 'keys.json');
    const ks = new AgentKeystore(file, 'correct-horse-battery');
    const created = ks.getOrCreate('momentum-01', 'momentum-01.fleet.darwinpool.eth', '0.0.5001');
    expect(created.evmAddress).toMatch(/^0x[\da-fA-F]{40}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain(created.evmPrivateKeyHex.slice(2));
    expect(raw).not.toContain(created.hederaPrivateKeyHex.slice(2));
    const reloaded = new AgentKeystore(file, 'correct-horse-battery').toSigningMaterial('momentum-01');
    expect(reloaded.evmAccount.address).toBe(created.evmAddress);
    expect(`0x${reloaded.hederaKey.toStringRaw()}`).toBe(created.hederaPrivateKeyHex);
    expect(ks.getOrCreate('momentum-01').evmAddress).toBe(created.evmAddress);
  });

  it('rejects wrong password, tampered ciphertext/authTag and group-readable file perms', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dp-ks-')); dirs.push(dir);
    const file = join(dir, 'keys.json');
    const ks = new AgentKeystore(file, 'secret-passphrase');
    ks.getOrCreate('naive-03');
    expect(() => new AgentKeystore(file, 'wrong-passphrase').loadAll()).toThrow();
    const env = JSON.parse(readFileSync(file, 'utf8')) as { ciphertext: string };
    const flipped = (env.ciphertext[0] === 'a' ? 'b' : 'a') + env.ciphertext.slice(1);
    writeFileSync(file, JSON.stringify({ ...env, ciphertext: flipped }), { mode: 0o600 });
    expect(() => ks.loadAll()).toThrow();
    writeFileSync(file, JSON.stringify(env), { mode: 0o600 });
    chmodSync(file, 0o644);
    expect(() => ks.loadAll()).toThrow(/Insecure keystore permissions/);
  });
});
