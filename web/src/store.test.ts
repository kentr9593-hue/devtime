import { beforeAll, describe, expect, it, vi } from 'vitest';

const reply = { status: 404, body: '{"error":"not found"}' };
vi.mock('./platform', () => ({ isDesktop: false, httpRequest: vi.fn(async () => reply) }));

let store: typeof import('./store');
beforeAll(async () => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) });
  vi.stubGlobal('window', { location: { origin: 'http://host' }, addEventListener() {} });
  store = await import('./store');
});

describe('optionalApi', () => {
  it('returns null on 404 (older host without the endpoint)', async () => {
    reply.status = 404;
    expect(await store.optionalApi('GET', '/api/nope')).toBeNull();
  });
  it('returns null on 405', async () => {
    reply.status = 405;
    expect(await store.optionalApi('GET', '/api/nope')).toBeNull();
  });
  it('still throws on a server error', async () => {
    reply.status = 500;
    reply.body = '{"error":"boom"}';
    await expect(store.optionalApi('GET', '/api/x')).rejects.toThrow('boom');
  });
});
