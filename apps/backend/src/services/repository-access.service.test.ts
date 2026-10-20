import { beforeEach, describe, expect, it, vi } from 'vitest';
const { updateMany, cancel, clear } = vi.hoisted(() => ({ updateMany: vi.fn(), cancel: vi.fn(), clear: vi.fn() }));
vi.mock('../config/prisma', () => ({ default: { repository: { updateMany } } }));
vi.mock('../workers/review-recovery', () => ({ cancelDisconnectedReviews: cancel }));
vi.mock('./repository-context-cache.service', () => ({ RepositoryContextCache: class { clearRepository = clear; } }));
import { revokeRepositoryAccess } from './repository-access.service';

beforeEach(() => {
  vi.resetAllMocks();
  updateMany.mockResolvedValue({ count: 1 });
});

describe('revoking a saved repository connection', () => {
  it('deactivates only the owned repository, stops work and clears saved code/delivery payloads', async () => {
    await revokeRepositoryAccess('repo', 'owner');
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'repo', userId: 'owner' }, data: { isActive: false } });
    expect(cancel).toHaveBeenCalledExactlyOnceWith('repo');
    expect(clear).toHaveBeenCalledExactlyOnceWith('repo');
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(cancel.mock.invocationCallOrder[0]!);
  });

  it('does not cancel or clear anything if ownership changed', async () => {
    updateMany.mockResolvedValueOnce({ count: 0 });
    await revokeRepositoryAccess('repo', 'former-owner');
    expect(cancel).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });

  it('does not clean up another connection if the durable revocation could not be saved', async () => {
    updateMany.mockRejectedValueOnce(new Error('Database unavailable'));
    await expect(revokeRepositoryAccess('repo', 'owner')).rejects.toThrow('Database unavailable');
    expect(cancel).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});
