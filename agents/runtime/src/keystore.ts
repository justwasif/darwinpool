import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PrivateKey } from '@hashgraph/sdk';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import { z } from 'zod';

const HexKeySchema = z.string().regex(/^0x[\da-f]{64}$/i);
export const AgentKeysSchema = z.strictObject({
  agentId: z.string().min(1),
  ensName: z.string().min(1),
  hederaAccountId: z.string().optional(),
  hederaPrivateKeyHex: HexKeySchema,
  evmPrivateKeyHex: HexKeySchema,
  evmAddress: z.string().regex(/^0x[\da-f]{40}$/i),
  createdAt: z.number().int().nonnegative(),
});
export type AgentKeys = z.infer<typeof AgentKeysSchema>;

const KeystoreEnvelopeSchema = z.strictObject({
  version: z.literal(1),
  kdf: z.literal('scrypt'),
  salt: z.string().regex(/^[\da-f]{32}$/),
  iv: z.string().regex(/^[\da-f]{24}$/),
  authTag: z.string().regex(/^[\da-f]{32}$/),
  ciphertext: z.string().min(2),
});
const KeystorePayloadSchema = z.record(z.string(), AgentKeysSchema);

export class AgentKeystore {
  readonly path: string;
  private readonly secret: string;

  constructor(path = process.env.AGENT_KEYSTORE_PATH ?? 'keys/agents.keystore.json', secret = process.env.AGENT_KEYSTORE_PASSWORD ?? process.env.AGENT_KEYSTORE_SECRET ?? '') {
    if (!path.trim()) throw new Error('Keystore path is required');
    if (secret.length < 8) throw new Error('Keystore secret must be at least 8 characters');
    this.path = path;
    this.secret = secret;
  }

  private deriveKey(salt: Buffer): Buffer {
    return scryptSync(this.secret, salt, 32, { N: 16384, r: 8, p: 1 });
  }

  loadAll(): Record<string, AgentKeys> {
    if (!existsSync(this.path)) return {};
    const mode = statSync(this.path).mode & 0o777;
    if ((mode & 0o077) !== 0) throw new Error(`Insecure keystore permissions: ${mode.toString(8)}`);
    const env = KeystoreEnvelopeSchema.parse(JSON.parse(readFileSync(this.path, 'utf8')));
    const key = this.deriveKey(Buffer.from(env.salt, 'hex'));
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(env.authTag, 'hex'));
    const plain = Buffer.concat([decipher.update(Buffer.from(env.ciphertext, 'hex')), decipher.final()]).toString('utf8');
    return KeystorePayloadSchema.parse(JSON.parse(plain));
  }

  saveAll(records: Record<string, AgentKeys>): void {
    const validated = KeystorePayloadSchema.parse(records);
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.deriveKey(salt), iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(validated), 'utf8'), cipher.final()]);
    const envelope = {
      version: 1 as const, kdf: 'scrypt' as const,
      salt: salt.toString('hex'), iv: iv.toString('hex'),
      authTag: cipher.getAuthTag().toString('hex'), ciphertext: ciphertext.toString('hex'),
    };
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(envelope), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
    chmodSync(this.path, 0o600);
  }

  get(agentId: string): AgentKeys | undefined {
    return this.loadAll()[agentId];
  }

  upsert(entry: AgentKeys): AgentKeys {
    const parsed = AgentKeysSchema.parse(entry);
    const all = this.loadAll();
    all[parsed.agentId] = parsed;
    this.saveAll(all);
    return parsed;
  }

  getOrCreate(agentId: string, ensName = `${agentId}.fleet.darwinpool.eth`, hederaAccountId?: string): AgentKeys {
    const existing = this.get(agentId);
    if (existing) {
      if (hederaAccountId && existing.hederaAccountId !== hederaAccountId) return this.upsert({ ...existing, hederaAccountId });
      return existing;
    }
    const hederaKey = PrivateKey.generateECDSA();
    const evmKey = generatePrivateKey();
    const account = privateKeyToAccount(evmKey);
    return this.upsert({
      agentId, ensName, ...(hederaAccountId ? { hederaAccountId } : {}),
      hederaPrivateKeyHex: `0x${hederaKey.toStringRaw()}` as Hex,
      evmPrivateKeyHex: evmKey,
      evmAddress: account.address as Address,
      createdAt: Date.now(),
    });
  }

  toSigningMaterial(agentId: string) {
    const record = this.get(agentId);
    if (!record) throw new Error(`Agent key not found: ${agentId}`);
    return {
      record,
      hederaKey: PrivateKey.fromStringECDSA(record.hederaPrivateKeyHex.slice(2)),
      evmAccount: privateKeyToAccount(record.evmPrivateKeyHex as Hex),
    };
  }
}
