import prisma from '../config/prisma';
import { EncryptionService } from './encryption.service';
import { AiRequestError } from './ai/ai-request-policy';
import type { Prisma } from '@prisma/client';

export type ReviewCheckpointStage = 'REVIEW' | 'TEST_GAPS' | 'RULE_CLASSIFICATION' | 'ARTIFACT' | 'REVIEW_PLAN' | `REVIEW_GROUP:${string}` | `INVESTIGATION:${string}`;
const key = (jobId: string, stage: ReviewCheckpointStage) => ({ analysisJobId_stage: { analysisJobId: jobId, stage } });

/** STARTED without a saved answer is ambiguous: never dispatch paid work again. */
export async function loadReviewCheckpoint<T>(jobId: string, stage: ReviewCheckpointStage): Promise<{ value: T } | null> {
  const row = await prisma.reviewCheckpoint.findUnique({ where: key(jobId, stage) });
  if (!row) return null;
  try {
    if (row.state !== 'READY' || !row.encryptedData || !row.iv || !row.authTag || !row.salt) throw new Error();
    const saved = JSON.parse(await EncryptionService.decrypt(row.encryptedData, row.iv, row.authTag, row.salt));
    if (saved.version !== 1 || saved.jobId !== jobId || saved.stage !== stage || !Object.hasOwn(saved, 'value')) throw new Error();
    return { value: saved.value as T };
  } catch {
    throw new AiRequestError('ai-request-unconfirmed');
  }
}

/** Retry only the durable write, with the completed answer still held in memory. */
export async function saveReviewCheckpoint<T>(jobId: string, stage: ReviewCheckpointStage, value: T): Promise<void> {
  const sealed = await EncryptionService.encrypt(JSON.stringify({ version: 1, jobId, stage, value }));
  for (let attempt = 0; ; attempt++) {
    try {
      await prisma.reviewCheckpoint.upsert({
        where: key(jobId, stage),
        create: { analysisJobId: jobId, stage, state: 'READY', ...sealed },
        update: { state: 'READY', ...sealed },
      });
      return;
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }
}

/** Unique persisted claim precedes the request; a queue replay reads the answer. */
export async function runPaidReviewStep<T>(jobId: string, stage: Exclude<ReviewCheckpointStage, 'ARTIFACT'>, run: () => Promise<T>): Promise<T> {
  const saved = await loadReviewCheckpoint<T>(jobId, stage);
  if (saved) return saved.value;
  try {
    await prisma.reviewCheckpoint.create({ data: { analysisJobId: jobId, stage, state: 'STARTED' } });
  } catch (error) {
    if ((error as { code?: string })?.code !== 'P2002') throw error;
    const winner = await loadReviewCheckpoint<T>(jobId, stage);
    if (winner) return winner.value;
    throw new AiRequestError('ai-request-unconfirmed');
  }
  let value: T;
  try { value = await run(); }
  catch (error) {
    // Only explicit provider rejections that existing policy calls retryable
    // can release this claim. A crash/timeout/unknown outcome leaves it intact.
    if (error instanceof AiRequestError && error.retryable) {
      await prisma.reviewCheckpoint.deleteMany({ where: { analysisJobId: jobId, stage, state: 'STARTED' } });
    }
    throw error;
  }
  try { await saveReviewCheckpoint(jobId, stage, value); }
  catch {
    // Do not turn a failed post-response save into another provider request.
    throw new AiRequestError('ai-request-unconfirmed');
  }
  return value;
}

const emptyPayload = { encryptedData: null, iv: null, authTag: null, salt: null };
export async function purgeRepositoryReviewCheckpointPayloads(repositoryId: string) {
  return prisma.reviewCheckpoint.updateMany({ where: { analysisJob: { repositoryId } }, data: emptyPayload });
}

/** Keep claim receipts, not extra source copies, after completion/disconnection. */
export async function purgeExpiredReviewCheckpointPayloads() {
  const where: Prisma.ReviewCheckpointWhereInput = { encryptedData: { not: null }, OR: [
    { analysisJob: { status: { in: ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMEOUT', 'SKIPPED'] } } },
    { analysisJob: { repository: { isActive: false } } },
    { updatedAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  ] };
  const rows = await prisma.reviewCheckpoint.findMany({ where, select: { analysisJobId: true, stage: true },
    orderBy: { updatedAt: 'asc' }, take: 500 });
  if (!rows.length) return 0;
  await prisma.reviewCheckpoint.updateMany({ where: { AND: [where, { OR: rows }] }, data: emptyPayload });
  return rows.length;
}
