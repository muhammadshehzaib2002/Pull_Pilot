import { beforeEach, describe, expect, it, vi } from 'vitest';

const { create, remove, post } = vi.hoisted(() => ({ create: vi.fn(), remove: vi.fn(), post: vi.fn() }));
vi.mock('../config/prisma', () => ({ default: { quotaNotice: { create, delete: remove } } }));
import { postQuotaNoticeOnce } from './quota-notice.service';

const key = { githubRepoId: 123n, pullNumber: 7, billingMonth: '2026-10' };
const send = (noticeKey = key) => postQuotaNoticeOnce(noticeKey, { createIssueComment: post }, 'o', 'r', 'Limit reached');

beforeEach(() => {
  vi.resetAllMocks();
  const claims = new Set<string>();
  create.mockImplementation(async ({ data }) => {
    const id = `${data.githubRepoId}/${data.pullNumber}/${data.billingMonth}`;
    if (claims.has(id)) throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
    claims.add(id); return data;
  });
  post.mockResolvedValue({ ok: true });
});

describe('monthly quota notice claims', () => {
  it('posts once across concurrent attempts for the same repository, PR and month', async () => {
    await Promise.all(Array.from({ length: 20 }, () => send()));
    expect(post).toHaveBeenCalledExactlyOnceWith('o', 'r', 7, 'Limit reached');
  });

  it('keeps repositories, PRs and months independent', async () => {
    await send();
    await send({ ...key, githubRepoId: 456n });
    await send({ ...key, pullNumber: 8 });
    await send({ ...key, billingMonth: '2026-11' });
    expect(post).toHaveBeenCalledTimes(4);
  });

  it('does not post when a durable claim already exists from an earlier API process', async () => {
    create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint'), { code: 'P2002' }));
    await send();
    expect(post).not.toHaveBeenCalled();
  });

  it.each(['REJECTED', 'RETRYABLE'])('allows another attempt after a definite %s rejection', async failure => {
    post.mockResolvedValueOnce({ ok: false, failure });
    await send();
    expect(remove).toHaveBeenCalledWith({ where: { githubRepoId_pullNumber_billingMonth: key } });
  });

  it('retains its claim after an ambiguous GitHub response to prevent a second comment', async () => {
    post.mockResolvedValueOnce({ ok: false, failure: 'UNKNOWN' });
    await send(); await send();
    expect(post).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalled();
  });

  it('retains its claim if the comment request throws after GitHub may have accepted it', async () => {
    post.mockRejectedValueOnce(new Error('Connection reset'));
    await expect(send()).rejects.toThrow('Connection reset');
    await send();
    expect(post).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalled();
  });

  it('does not post if the database claim fails', async () => {
    create.mockRejectedValueOnce(new Error('Database unavailable'));
    await expect(send()).rejects.toThrow('Database unavailable');
    expect(post).not.toHaveBeenCalled();
  });
});
