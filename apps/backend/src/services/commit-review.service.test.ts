import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findFirst, create, update, queryRaw, transaction } = vi.hoisted(() => {
  const findFirst = vi.fn(), create = vi.fn(), update = vi.fn(), queryRaw = vi.fn();
  return { findFirst, create, update, queryRaw,
    transaction: vi.fn(async (run: any) => run({
      $queryRaw: queryRaw, analysisJob: { findFirst, create, update },
    })),
  };
});
vi.mock('../config/prisma', () => ({ default: { $transaction: transaction } }));
import { createCommitReview } from './commit-review.service';
import { Prisma } from '@prisma/client';

const input = { repositoryId: 'repo', eventType: 'PUSH' as const, referenceId: 'sha', commitSha: 'sha' };
beforeEach(() => {
  vi.clearAllMocks();
  queryRaw.mockResolvedValue([{ id: 'repo' }]);
  findFirst.mockResolvedValue(null);
  create.mockResolvedValue({ id: 'new' });
});

describe('atomic commit review claim', () => {
  it('locks before looking up or inserting, with a fresh snapshot after the lock', async () => {
    expect(await createCommitReview(input)).toEqual({ created: true, job: { id: 'new' } });
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'ReadCommitted' });
    const [sql, value] = queryRaw.mock.calls[0]!;
    expect(sql.join('?')).toBe('SELECT id FROM repositories WHERE id = ? FOR UPDATE');
    expect(value).toBe('repo');
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(findFirst.mock.invocationCallOrder[0]!);
    expect(findFirst.mock.invocationCallOrder[0]).toBeLessThan(create.mock.invocationCallOrder[0]!);
    expect(findFirst).toHaveBeenCalledWith({ where: { repositoryId: 'repo', commitSha: 'sha' }, select: {
      id: true, status: true, eventType: true, referenceId: true, quotaLedgerId: true, quotaRefundedAt: true, results: true,
    } });
  });

  it('returns an existing job without creating another event-specific job', async () => {
    findFirst.mockResolvedValue({ id: 'existing-push' });
    expect(await createCommitReview({ ...input, eventType: 'PULL_REQUEST', referenceId: '7' }))
      .toEqual({ created: false, job: { id: 'existing-push' } });
    expect(create).not.toHaveBeenCalled();
  });

  it('does not insert if the database lock fails', async () => {
    queryRaw.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(createCommitReview(input)).rejects.toThrow('database unavailable');
    expect(findFirst).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('reclaims an uncharged quota-blocked commit with the same job ID for a fresh entitlement check', async () => {
    findFirst.mockResolvedValue({ id: 'blocked', status: 'SKIPPED', quotaLedgerId: null,
      quotaRefundedAt: null, results: { reason: 'quota-exceeded' } });
    update.mockResolvedValue({ id: 'blocked', status: 'QUEUED' });
    expect(await createCommitReview(input)).toEqual({ created: true, job: { id: 'blocked', status: 'QUEUED' } });
    expect(update).toHaveBeenCalledWith({ where: { id: 'blocked' }, data: {
      eventType: 'PUSH', referenceId: 'sha', status: 'QUEUED', results: Prisma.DbNull,
    } });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    { status: 'COMPLETED', results: { reason: 'quota-exceeded' } },
    { status: 'FAILED', results: { reason: 'quota-exceeded' } },
    { status: 'CANCELLED', results: { reason: 'quota-exceeded' } },
    { status: 'SKIPPED', results: { reason: 'missing-api-key' } },
    { status: 'SKIPPED', results: null },
    { status: 'SKIPPED', results: { reason: 'quota-exceeded' }, quotaLedgerId: 'charged' },
    { status: 'SKIPPED', results: { reason: 'quota-exceeded' }, quotaRefundedAt: new Date() },
  ])('does not revive other terminal reviews or charged work: %j', async row => {
    findFirst.mockResolvedValue({ id: 'existing', ...row });
    expect(await createCommitReview(input)).toMatchObject({ created: false, job: { id: 'existing' } });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects an empty SHA instead of bypassing deduplication', async () => {
    await expect(createCommitReview({ ...input, commitSha: '' })).rejects.toThrow('commit SHA');
    expect(transaction).not.toHaveBeenCalled();
  });
});
