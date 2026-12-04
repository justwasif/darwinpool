import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as shared from '../src/index.js';

describe('shared package scaffold', () => {
  it('loads as an ES module without inventing business exports', () => {
    expect(Object.keys(shared)).toEqual([]);
  });

  it('exposes the compiled entrypoint and declarations', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(manifest.type).toBe('module');
    expect(manifest.exports).toBe('./dist/index.js');
    expect(manifest.types).toBe('./dist/index.d.ts');
  });
});
