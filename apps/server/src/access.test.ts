import { describe, expect, it } from 'vitest';
import { createAccessGate } from './access.js';

describe('private table access', () => {
  it('fails closed in production without a strong key', () => {
    expect(() => createAccessGate(undefined, true)).toThrow('GAME_ACCESS_KEY');
    expect(() => createAccessGate('short', true)).toThrow('GAME_ACCESS_KEY');
  });
  it('rejects missing and wrong keys and issues expiring reconnect tokens', () => {
    let time = 0;
    const gate = createAccessGate('test-only-access-key', true, () => time);
    expect(gate({}, 'client').error).toBe('ACCESS_REQUIRED');
    expect(gate({ accessKey: 'wrong' }, 'client').error).toBe('ACCESS_DENIED');
    const { token } = gate({ accessKey: 'test-only-access-key' }, 'client');
    expect(token).toHaveLength(64);
    expect(gate({ accessToken: token }, 'client')).toEqual({ token });
    time += 24 * 60 * 60 * 1000;
    expect(gate({ accessToken: token }, 'client').error).toBe('ACCESS_REQUIRED');
  });
  it('limits failed attempts and allows retry after the cooldown', () => {
    let time = 0;
    const gate = createAccessGate('test-only-access-key', true, () => time);
    for (let attempt = 0; attempt < 10; attempt++) expect(gate({ accessKey: 'wrong' }, 'client').error).toBe('ACCESS_DENIED');
    expect(gate({ accessKey: 'test-only-access-key' }, 'client').error).toBe('ACCESS_RATE_LIMIT');
    time = 60001;
    expect(gate({ accessKey: 'test-only-access-key' }, 'client').token).toBeTruthy();
  });
});
