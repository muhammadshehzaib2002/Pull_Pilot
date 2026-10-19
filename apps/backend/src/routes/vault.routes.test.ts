import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { request as httpRequest, type Server } from 'node:http';

const { encrypt, findVault, upsertVault, deleteVault, verify } = vi.hoisted(() => ({
  encrypt: vi.fn(), findVault: vi.fn(), upsertVault: vi.fn(), deleteVault: vi.fn(), verify: vi.fn(),
}));
vi.mock('../config/prisma', () => ({ default: {
  vault: { findUnique: findVault, upsert: upsertVault, deleteMany: deleteVault },
} }));
vi.mock('../services/encryption.service', () => ({ EncryptionService: { encryptVaultKey: encrypt } }));
vi.mock('../services/auth.service', () => ({
  SessionUnavailableError: class extends Error {}, AuthService: { verifySession: verify },
}));
import vaultRoutes from './vault.routes';
import { apiErrorHandler } from '../middlewares/api-error.middleware';
import { VAULT_WRITE_LIMIT, VAULT_WRITE_WINDOW_MS } from '../middlewares/vault-write-limit';

let server: Server, origin: string, userA: string, userB: string, testId = 0, now: number;
const sealed = { encryptedData: 'CIPHERTEXT', iv: 'IV', authTag: 'TAG', salt: 'SALT' };
beforeAll(async () => {
  const app = express();
  app.use(express.json()); app.use('/api/vault', vaultRoutes); app.use(apiErrorHandler);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
beforeEach(() => {
  vi.resetAllMocks();
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  userA = `vault-test-${++testId}-a`; userB = `vault-test-${testId}-b`;
  verify.mockImplementation(async (token: string) => {
    if (['session-a', 'rotated-session-a'].includes(token)) return { userId: userA, githubId: '7' };
    if (token === 'session-b') return { userId: userB, githubId: '8' };
    throw new Error('invalid session');
  });
  encrypt.mockResolvedValue(sealed);
  upsertVault.mockResolvedValue({ provider: 'CLAUDE', updatedAt: new Date('2026-10-20T00:00:00Z') });
  findVault.mockResolvedValue({ provider: 'CLAUDE', updatedAt: new Date('2026-10-20T00:00:00Z') });
  deleteVault.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.restoreAllMocks());

async function call(method = 'PUT', token: string | null = 'session-a', body: unknown = { provider: 'CLAUDE', apiKey: 'test-only-key' }, extraHeaders = {}) {
  const response = await fetch(`${origin}/api/vault`, { method, headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders,
  }, ...(method === 'PUT' ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

describe('authenticated vault write HTTP limits', () => {
  it('limits attempts before encryption and database writes', async () => {
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) expect((await call()).status).toBe(200);
    const blocked = await call();
    expect(blocked.status).toBe(429); expect(blocked.headers.get('Retry-After')).toBe('60');
    expect(encrypt).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT);
    expect(upsertVault).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT);
    expect(JSON.stringify(blocked.body)).not.toContain('test-only-key');
    expect((await call('PUT', 'session-b')).status).toBe(200);
    expect(upsertVault).toHaveBeenLastCalledWith(expect.objectContaining({ where: { userId: userB } }));
  });

  it('uses verified user identity across token rotation, client IPs and forged body IDs', async () => {
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) {
      expect((await call('PUT', i % 2 ? 'session-a' : 'rotated-session-a', {
        provider: 'CLAUDE', apiKey: 'test-only-key', userId: `forged-${i}`,
      }, { 'X-Forwarded-For': `192.0.2.${i + 1}`, 'X-User-Id': `fake-${i}` })).status).toBe(200);
    }
    expect((await call('PUT', 'rotated-session-a')).status).toBe(429);
    expect(upsertVault.mock.calls.every(([input]) => input.where.userId === userA)).toBe(true);
    expect(encrypt.mock.calls.every(([key, owner, provider]) => key === 'test-only-key' && owner === userA && provider === 'CLAUDE')).toBe(true);
  });

  it('rejects an eighty-request same-user burst while another user can save', async () => {
    let entered!: () => void, finish!: (value: typeof sealed) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    encrypt.mockImplementationOnce(() => { entered(); return new Promise(resolve => { finish = resolve; }); });
    const pending = call();
    await started;
    try {
      const blocked = await Promise.all(Array.from({ length: 80 }, () => call()));
      expect(blocked.every(result => result.status === 429)).toBe(true);
      expect(encrypt).toHaveBeenCalledOnce(); expect(upsertVault).not.toHaveBeenCalled();
      expect((await call('PUT', 'session-b')).status).toBe(200);
      expect(encrypt).toHaveBeenCalledTimes(2);
    } finally { finish(sealed); await pending; }
    expect((await call()).status).toBe(200);
  });

  it.each(['encryption', 'database'])('releases the per-user slot after an %s failure', async failure => {
    if (failure === 'encryption') encrypt.mockRejectedValueOnce(new Error('private failure detail'));
    else upsertVault.mockRejectedValueOnce(new Error('private failure detail'));
    const failed = await call();
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain('private failure detail');
    expect((await call()).status).toBe(200);
  });

  it('does not release a pending encryption operation when its client disconnects', async () => {
    let entered!: () => void, finish!: (value: typeof sealed) => void, closed!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const disconnected = new Promise<void>(resolve => { closed = resolve; });
    encrypt.mockImplementationOnce(() => { entered(); return new Promise(resolve => { finish = resolve; }); });
    const onRequest = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
      if (req.headers['x-test-abort'] === 'yes') { server.off('request', onRequest); res.once('close', closed); }
    };
    server.on('request', onRequest);
    const client = httpRequest(`${origin}/api/vault`, { method: 'PUT', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer session-a', 'X-Test-Abort': 'yes',
    } });
    client.on('error', () => {});
    client.end(JSON.stringify({ provider: 'CLAUDE', apiKey: 'test-only-key' }));
    await started;
    try {
      client.destroy(); await disconnected;
      expect((await call()).status).toBe(429);
      expect(encrypt).toHaveBeenCalledOnce();
    } finally { client.destroy(); finish(sealed); }
    await vi.waitFor(() => expect(upsertVault).toHaveBeenCalledOnce());
    expect((await call()).status).toBe(200);
  });

  it('recovers at the window boundary without extending it for blocked requests', async () => {
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) await call();
    now += 30_000;
    expect((await call()).headers.get('Retry-After')).toBe('30');
    now += VAULT_WRITE_WINDOW_MS - 30_000;
    expect((await call()).status).toBe(200);
  });

  it('keeps read and delete available after the write allowance is exhausted', async () => {
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) await call();
    expect((await call()).status).toBe(429);
    expect((await call('GET')).status).toBe(200);
    expect((await call('DELETE')).status).toBe(200);
    expect(encrypt).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT);
    expect(deleteVault).toHaveBeenCalledExactlyOnceWith({ where: { userId: userA } });
  });

  it('counts invalid saves but never encrypts them', async () => {
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) expect((await call('PUT', 'session-a', { provider: 'CLAUDE' })).status).toBe(400);
    expect((await call()).status).toBe(429);
    expect(encrypt).not.toHaveBeenCalled(); expect(upsertVault).not.toHaveBeenCalled();
  });

  it.each([null, 'invalid-session'])('authenticates before admitting key saves: %s', async token => {
    expect((await call('PUT', token)).status).toBe(401);
    expect(encrypt).not.toHaveBeenCalled(); expect(upsertVault).not.toHaveBeenCalled();
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) expect((await call()).status).toBe(200);
  });
});
