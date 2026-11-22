import { describe, it, expect, vi } from 'vitest';
import { chatKeys, redisChatStore } from './store';

describe('redisChatStore', () => {
  it('claims with SET NX EX, releases with DEL and counts with an expiring INCR', async () => {
    const redis = { set: vi.fn().mockResolvedValueOnce('OK').mockResolvedValueOnce(null), del: vi.fn(async () => 1), eval: vi.fn(async () => 3) };
    const store = redisChatStore(redis);
    expect(await store.claim('k', 60)).toBe(true);
    expect(await store.claim('k', 60)).toBe(false);
    expect(redis.set).toHaveBeenCalledWith('k', '1', 'EX', 60, 'NX');
    await store.release('k');
    expect(redis.del).toHaveBeenCalledWith('k');
    expect(await store.increment('c', 86400)).toBe(3);
    expect(redis.eval).toHaveBeenCalledWith(expect.stringContaining("redis.call('EXPIRE'"), 1, 'c', 86400);
  });

  it('fails closed when the counter is unreadable', async () => {
    const store = redisChatStore({ set: vi.fn(), del: vi.fn(), eval: vi.fn(async () => 'nope') });
    await expect(store.increment('c', 1)).rejects.toThrow();
  });

  it('uses opaque keys that separate repositories, comment kinds and pull requests', () => {
    expect(chatKeys.seen('r1', 'ISSUE', '1')).not.toBe(chatKeys.seen('r1', 'REVIEW', '1'));
    expect(chatKeys.seen('r1', 'ISSUE', '1')).not.toBe(chatKeys.seen('r2', 'ISSUE', '1'));
    expect(chatKeys.posted('r1', 'ISSUE', '1')).not.toBe(chatKeys.seen('r1', 'ISSUE', '1'));
    expect(chatKeys.pullRequestWindow('r1', 1, 5)).not.toBe(chatKeys.pullRequestWindow('r1', 2, 5));
    expect(chatKeys.seen('acme/api', 'ISSUE', '1')).not.toContain('acme');
  });
});
