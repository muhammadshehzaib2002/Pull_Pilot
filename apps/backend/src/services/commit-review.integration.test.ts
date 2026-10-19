import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createCommitReview } from './commit-review.service';

const url = process.env.COMMIT_REVIEW_TEST_DATABASE_URL;
describe.skipIf(!url)('commit claims on PostgreSQL', () => {
  let db: typeof import('../config/prisma').default;
  const userId = randomUUID();
  let repositoryId: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !target.pathname.endsWith('_test') || process.env.DATABASE_URL !== url) {
      throw new Error('Commit review tests require an explicitly selected local disposable *_test database');
    }
    db = (await import('../config/prisma')).default;
    await db.user.create({ data: { id: userId, githubId: userId, username: 'commit-review-test' } });
    repositoryId = (await db.repository.create({ data: { userId, githubRepoId: BigInt(Date.now()), fullName: 'commit/review' } })).id;
  });
  afterAll(async () => {
    if (db) {
      await db.user.delete({ where: { id: userId } });
      await db.$disconnect();
    }
  });

  it('creates one job when push and PR claims arrive concurrently on different connections', async () => {
    const { PrismaClient } = await import('@prisma/client');
    const other = new PrismaClient();
    try {
      const sha = randomUUID();
      const claims = await Promise.all(Array.from({ length: 8 }, (_, i) => createCommitReview({
        repositoryId, commitSha: sha, eventType: i % 2 ? 'PULL_REQUEST' : 'PUSH',
        referenceId: i % 2 ? '7' : sha,
      }, i % 2 ? other : db)));
      expect(claims.filter(claim => claim.created)).toHaveLength(1);
      expect(new Set(claims.map(claim => claim.job.id)).size).toBe(1);
      expect(await db.analysisJob.count({ where: { repositoryId, commitSha: sha } })).toBe(1);
    } finally { await other.$disconnect(); }
  });

  it('recognizes existing jobs written before this fix, across event types', async () => {
    const sha = randomUUID();
    const old = await db.analysisJob.create({ data: {
      repositoryId, commitSha: sha, eventType: 'PUSH', referenceId: sha, status: 'COMPLETED',
    } });
    expect(await createCommitReview({ repositoryId, commitSha: sha, eventType: 'PULL_REQUEST', referenceId: '8' }, db))
      .toMatchObject({ created: false, job: { id: old.id } });
  });
});
