import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';

type CommitReviewInput = {
  repositoryId: string;
  eventType: 'PUSH' | 'PULL_REQUEST';
  referenceId: string;
  commitSha: string;
};

/** All automatic producers must claim a commit before reserving quota. */
export async function createCommitReview(input: CommitReviewInput, db = prisma) {
  if (!input.commitSha) throw new Error('A commit SHA is required for an automatic review');
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    // Serialize the lookup and insert across API/worker processes. The legacy
    // unique index includes event/ref, so it cannot arbitrate push-vs-PR races.
    // Keep this transaction short: no quota, queue, or GitHub calls under lock.
    await tx.$queryRaw`SELECT id FROM repositories WHERE id = ${input.repositoryId} FOR UPDATE`;
    const existing = await tx.analysisJob.findFirst({
      where: { repositoryId: input.repositoryId, commitSha: input.commitSha },
      select: { id: true, status: true, eventType: true, referenceId: true,
        quotaLedgerId: true, quotaRefundedAt: true, results: true },
    });
    if (existing) {
      const results = existing.results;
      // No work or charge happened for quota-blocked commits. Reclaim the same
      // row so current entitlements are checked again after an upgrade/reset.
      if (existing.status === 'SKIPPED' && !existing.quotaLedgerId && !existing.quotaRefundedAt &&
          results && typeof results === 'object' && !Array.isArray(results) && results.reason === 'quota-exceeded') {
        const job = await tx.analysisJob.update({ where: { id: existing.id }, data: {
          eventType: input.eventType, referenceId: input.referenceId,
          status: 'QUEUED', results: Prisma.DbNull,
        } });
        return { created: true as const, job };
      }
      return { created: false as const, job: existing };
    }
    const job = await tx.analysisJob.create({ data: { ...input, status: 'QUEUED' } });
    return { created: true as const, job };
  }, { isolationLevel: 'ReadCommitted' });
}
