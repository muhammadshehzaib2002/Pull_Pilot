import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { loadReviewCheckpoint, runPaidReviewStep } from './review-checkpoint.service';
const url = process.env.REVIEW_CHECKPOINT_TEST_DATABASE_URL;

describe.skipIf(!url)('paid review checkpoints on PostgreSQL', () => {
  let db: typeof import('../config/prisma').default;
  let repositoryId: string;
  const userId = randomUUID();
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !target.pathname.endsWith('_test') || process.env.DATABASE_URL !== url) {
      throw new Error('Checkpoint tests require an explicitly selected local disposable *_test database');
    }
    db = (await import('../config/prisma')).default;
    await db.user.create({ data: { id: userId, githubId: userId, username: 'checkpoint-test' } });
    repositoryId = (await db.repository.create({ data: {
      userId, githubRepoId: BigInt(Date.now()), fullName: 'checkpoint/test',
    } })).id;
  });
  afterAll(async () => {
    if (db) { await db.user.delete({ where: { id: userId } }); await db.$disconnect(); }
  });
  async function job() {
    return db.analysisJob.create({ data: { repositoryId, eventType: 'PUSH', referenceId: randomUUID() } });
  }

  it('stores an encrypted answer that a later invocation can reuse', async () => {
    const current = await job();
    const run = vi.fn(async () => ({ suggestions: [], privateSource: 'source-value' }));
    await runPaidReviewStep(current.id, 'REVIEW', run);
    const stored = await db.reviewCheckpoint.findUniqueOrThrow({
      where: { analysisJobId_stage: { analysisJobId: current.id, stage: 'REVIEW' } },
    });
    expect(stored.state).toBe('READY');
    expect(stored.encryptedData).not.toContain('source-value');
    expect(await runPaidReviewStep(current.id, 'REVIEW', run)).toEqual({ suggestions: [], privateSource: 'source-value' });
    expect(run).toHaveBeenCalledOnce();
  });

  it('uniquely claims concurrent paid requests in the database', async () => {
    const current = await job();
    const run = vi.fn(async () => []);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => runPaidReviewStep(current.id, 'REVIEW', run)));
    expect(results.some(result => result.status === 'fulfilled')).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(await db.reviewCheckpoint.count({ where: { analysisJobId: current.id } })).toBe(1);
  });

  it('retains a crash receipt without replay, and cascades it with the job', async () => {
    const current = await job();
    await db.reviewCheckpoint.create({ data: { analysisJobId: current.id, stage: 'REVIEW', state: 'STARTED' } });
    const run = vi.fn();
    await expect(runPaidReviewStep(current.id, 'REVIEW', run)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    expect(run).not.toHaveBeenCalled();
    await db.analysisJob.delete({ where: { id: current.id } });
    expect(await loadReviewCheckpoint(current.id, 'REVIEW')).toBeNull();
  });
});
