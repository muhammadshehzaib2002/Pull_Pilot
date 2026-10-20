import type { Prisma } from '@prisma/client';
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
        quotaLedgerId: true, quotaRefundedAt: true },
    });
    if (existing) return { created: false as const, job: existing };
    const job = await tx.analysisJob.create({ data: { ...input, status: 'QUEUED' } });
    return { created: true as const, job };
  }, { isolationLevel: 'ReadCommitted' });
}
