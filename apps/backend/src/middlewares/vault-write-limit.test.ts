import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestHandler } from 'express';
import { limitVaultWrites, VAULT_WRITE_LIMIT, VAULT_WRITE_WINDOW_MS, VAULT_WRITE_MAX_USERS } from './vault-write-limit';
import { mockReq, mockRes } from '../test-utils/express-mocks';

let now: number;
const request = (userId?: string) => mockReq({
  ...(userId ? { auth: { userId, githubId: '7' } } : {}), body: { apiKey: 'private-key', userId: 'forged-user' },
});
const response = () => { const res = mockRes() as any; res.set = vi.fn(() => res); return res; };
async function invoke(limiter: RequestHandler, userId = 'user-a') {
  const res = response(); await limiter(request(userId), res, vi.fn()); return res;
}
beforeEach(() => { now = 1_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); });
afterEach(() => vi.restoreAllMocks());

describe('per-user vault write admission', () => {
  it('allows five attempts, rejects excess work, and leaves other users independent', async () => {
    const save = vi.fn(async (_req, res) => res.json({ ok: true }));
    const limiter = limitVaultWrites(save);
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) await invoke(limiter);
    const blocked = await invoke(limiter);
    expect(blocked.status).toHaveBeenCalledWith(429);
    expect(blocked.set).toHaveBeenCalledWith('Retry-After', '60');
    expect(save).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT);
    expect(JSON.stringify(blocked.json.mock.calls)).not.toContain('private-key');
    await invoke(limiter, 'user-b');
    expect(save).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT + 1);
  });

  it('reports the remaining wait without extending the original window', async () => {
    const save = vi.fn(async () => {}), limiter = limitVaultWrites(save);
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) await invoke(limiter);
    now += 30_100;
    expect((await invoke(limiter)).set).toHaveBeenCalledWith('Retry-After', '30');
    now += 29_900;
    await invoke(limiter);
    expect(save).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT + 1);
  });

  it('admits one unfinished save despite a same-user burst and window rollover', async () => {
    let finish!: () => void;
    const save = vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const limiter = limitVaultWrites(save);
    const pending = invoke(limiter);
    const blocked = await Promise.all(Array.from({ length: 80 }, () => invoke(limiter)));
    expect(blocked.every(res => res.status.mock.calls[0]?.[0] === 429)).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    now += VAULT_WRITE_WINDOW_MS;
    expect((await invoke(limiter)).status).toHaveBeenCalledWith(429);
    await invoke(limiter, 'user-b');
    expect(save).toHaveBeenCalledTimes(2);
    finish(); await pending;
    await invoke(limiter);
    expect(save).toHaveBeenCalledTimes(3);
  });

  it('holds the operation slot after response close until the async handler settles', async () => {
    let finish!: () => void;
    const save = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const limiter = limitVaultWrites(save);
    const res = response();
    // The guard intentionally installs no response-close release callback.
    res.once = vi.fn();
    const pending = limiter(request('user-a'), res, vi.fn());
    expect(res.once).not.toHaveBeenCalled();
    expect((await invoke(limiter)).status).toHaveBeenCalledWith(429);
    finish(); await pending;
  });

  it('releases concurrency after a handler failure, while keeping the attempt counted', async () => {
    const save = vi.fn(async () => {}).mockRejectedValueOnce(new Error('database unavailable'));
    const limiter = limitVaultWrites(save);
    await expect(invoke(limiter)).rejects.toThrow('database unavailable');
    for (let i = 1; i < VAULT_WRITE_LIMIT; i++) await invoke(limiter);
    expect((await invoke(limiter)).status).toHaveBeenCalledWith(429);
    expect(save).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT);
  });

  it('counts validation failures before any expensive operation could run', async () => {
    const save = vi.fn(async (_req, res) => res.status(400).json({ error: 'bad input' }));
    const limiter = limitVaultWrites(save);
    for (let i = 0; i < VAULT_WRITE_LIMIT; i++) await invoke(limiter);
    expect((await invoke(limiter)).status).toHaveBeenCalledWith(429);
    expect(save).toHaveBeenCalledTimes(VAULT_WRITE_LIMIT);
  });

  it('requires authenticated identity instead of trusting a body-supplied user ID', async () => {
    const save = vi.fn(async () => {}), limiter = limitVaultWrites(save);
    const res = response();
    await limiter(request(), res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(401);
    expect(save).not.toHaveBeenCalled();
  });

  it('bounds user tracking without evicting live rate limits', async () => {
    const save = vi.fn(async () => {}), limiter = limitVaultWrites(save);
    const res = response();
    for (let i = 0; i < VAULT_WRITE_MAX_USERS; i++) await limiter(request(`user-${i}`), res, () => {});
    expect((await invoke(limiter, 'new-user')).status).toHaveBeenCalledWith(503);
    for (let i = 1; i < VAULT_WRITE_LIMIT; i++) await invoke(limiter, 'user-0');
    expect((await invoke(limiter, 'user-0')).status).toHaveBeenCalledWith(429);
    now += VAULT_WRITE_WINDOW_MS;
    expect((await invoke(limiter, 'new-user')).status).not.toHaveBeenCalled();
  });

  it('prunes expired users without dropping an unfinished operation', async () => {
    let finish!: () => void;
    const save = vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const limiter = limitVaultWrites(save);
    const pending = invoke(limiter, 'held-user');
    const res = response();
    for (let i = 1; i < VAULT_WRITE_MAX_USERS; i++) await limiter(request(`user-${i}`), res, () => {});
    now += VAULT_WRITE_WINDOW_MS;
    expect((await invoke(limiter, 'new-user')).status).not.toHaveBeenCalled();
    expect((await invoke(limiter, 'held-user')).status).toHaveBeenCalledWith(429);
    finish(); await pending;
  });
});
