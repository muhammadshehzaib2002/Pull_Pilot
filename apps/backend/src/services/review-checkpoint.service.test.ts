import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { rows, db } = vi.hoisted(() => ({ rows: new Map<string, any>(), db: {
  findUnique: vi.fn(), create: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(),
} }));
vi.mock('../config/prisma', () => ({ default: { reviewCheckpoint: db } }));
import { loadReviewCheckpoint, runPaidReviewStep, saveReviewCheckpoint,
  purgeExpiredReviewCheckpointPayloads, purgeRepositoryReviewCheckpointPayloads } from './review-checkpoint.service';
import { AiRequestError } from './ai/ai-request-policy';
import { EncryptionService } from './encryption.service';

const rowKey = (jobId: string, stage: string) => `${jobId}:${stage}`;
beforeEach(() => {
  vi.resetAllMocks(); rows.clear();
  db.findUnique.mockImplementation(async ({ where }: any) => {
    const { analysisJobId, stage } = where.analysisJobId_stage;
    return rows.get(rowKey(analysisJobId, stage)) ?? null;
  });
  db.create.mockImplementation(async ({ data }: any) => {
    const key = rowKey(data.analysisJobId, data.stage);
    if (rows.has(key)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
    rows.set(key, { ...data }); return data;
  });
  db.upsert.mockImplementation(async ({ where, create, update }: any) => {
    const { analysisJobId, stage } = where.analysisJobId_stage;
    const key = rowKey(analysisJobId, stage);
    const row = rows.has(key) ? { ...rows.get(key), ...update } : create;
    rows.set(key, row); return row;
  });
  db.deleteMany.mockImplementation(async ({ where }: any) => ({ count: rows.delete(rowKey(where.analysisJobId, where.stage)) ? 1 : 0 }));
  db.findMany.mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('durable paid review steps', () => {
  it('claims before dispatch, encrypts the answer, and reuses it on queue replay', async () => {
    const answer = [{ issue: 'private-source', suggestion: 'private-answer' }];
    const run = vi.fn(async () => {
      expect(rows.get('job:REVIEW').state).toBe('STARTED'); return answer;
    });
    expect(await runPaidReviewStep('job', 'REVIEW', run)).toEqual(answer);
    expect(JSON.stringify([...rows.values()])).not.toMatch(/private-source|private-answer/);
    expect(await runPaidReviewStep('job', 'REVIEW', run)).toEqual(answer);
    expect(run).toHaveBeenCalledOnce();
  });

  it.each([[], null])('reuses an empty/null result instead of treating it as a cache miss: %j', async value => {
    const run = vi.fn(async () => value);
    await runPaidReviewStep('job', 'TEST_GAPS', run);
    expect(await runPaidReviewStep('job', 'TEST_GAPS', run)).toEqual(value);
    expect(run).toHaveBeenCalledOnce();
  });

  it('retries a failed response save, never the successful AI call', async () => {
    db.upsert.mockRejectedValueOnce(new Error('temporary database outage'));
    const run = vi.fn(async () => ['answer']);
    expect(await runPaidReviewStep('job', 'REVIEW', run)).toEqual(['answer']);
    expect(db.upsert).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledOnce();
  });

  it('keeps the started receipt if all answer writes fail, preventing another charge', async () => {
    db.upsert.mockRejectedValue(new Error('database outage with private details'));
    const run = vi.fn(async () => ['answer']);
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed', retryable: false });
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    expect(run).toHaveBeenCalledOnce();
    expect(db.upsert).toHaveBeenCalledTimes(3);
  });

  it('does not dispatch if the initial claim fails', async () => {
    db.create.mockRejectedValueOnce(new Error('database unavailable'));
    const run = vi.fn();
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toThrow('database unavailable');
    expect(run).not.toHaveBeenCalled();
  });

  it('never re-dispatches a started request after a crash or ambiguous error', async () => {
    const run = vi.fn(async () => { throw new Error('connection lost'); });
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toThrow('connection lost');
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ retryable: false });
    expect(run).toHaveBeenCalledOnce();
  });

  it('allows a retry after an explicit retryable provider rejection', async () => {
    const run = vi.fn().mockRejectedValueOnce(new AiRequestError('ai-rate-limited', 'Claude', 429)).mockResolvedValueOnce([]);
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ retryable: true });
    expect(await runPaidReviewStep('job', 'REVIEW', run)).toEqual([]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('only one concurrent claimant dispatches paid work', async () => {
    let finish!: (value: string[]) => void;
    const run = vi.fn(() => new Promise<string[]>(resolve => { finish = resolve; }));
    const first = runPaidReviewStep('job', 'REVIEW', run);
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    finish(['answer']); await first;
    expect(run).toHaveBeenCalledOnce();
  });

  it('rejects corrupt ciphertext or an answer moved to a different job/stage', async () => {
    await saveReviewCheckpoint('job', 'REVIEW', ['answer']);
    rows.set('other:REVIEW', rows.get('job:REVIEW'));
    await expect(loadReviewCheckpoint('other', 'REVIEW')).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    rows.get('job:REVIEW').authTag = '0'.repeat(32);
    await expect(loadReviewCheckpoint('job', 'REVIEW')).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
  });

  it('does not repeat paid work if encrypting the returned answer fails', async () => {
    vi.spyOn(EncryptionService, 'encrypt').mockRejectedValueOnce(new Error('encryption unavailable'));
    const run = vi.fn(async () => ['answer']);
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    await expect(runPaidReviewStep('job', 'REVIEW', run)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    expect(run).toHaveBeenCalledOnce();
  });

  it('purges extra payloads in bounded batches while preserving claim rows', async () => {
    db.findMany.mockResolvedValueOnce([{ analysisJobId: 'job', stage: 'REVIEW' }]);
    expect(await purgeExpiredReviewCheckpointPayloads()).toBe(1);
    expect(db.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 500 }));
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: {
      encryptedData: null, iv: null, authTag: null, salt: null,
    } }));
    expect(db.deleteMany).not.toHaveBeenCalled();
    await purgeRepositoryReviewCheckpointPayloads('repo');
    expect(db.updateMany).toHaveBeenLastCalledWith({ where: { analysisJob: { repositoryId: 'repo' } },
      data: { encryptedData: null, iv: null, authTag: null, salt: null } });
  });
});
