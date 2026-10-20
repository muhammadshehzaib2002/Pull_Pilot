import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findFirst, create, queryRaw, transaction } = vi.hoisted(() => {
  const findFirst = vi.fn(), create = vi.fn(), queryRaw = vi.fn();
  return { findFirst, create, queryRaw,
    transaction: vi.fn(async (run: any) => run({
      $queryRaw: queryRaw, analysisJob: { findFirst, create },
    })),
  };
});
vi.mock('../config/prisma', () => ({ default: { $transaction: transaction } }));
import { createCommitReview } from './commit-review.service';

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
      id: true, status: true, eventType: true, referenceId: true, quotaLedgerId: true, quotaRefundedAt: true,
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

  it('rejects an empty SHA instead of bypassing deduplication', async () => {
    await expect(createCommitReview({ ...input, commitSha: '' })).rejects.toThrow('commit SHA');
    expect(transaction).not.toHaveBeenCalled();
  });
});
