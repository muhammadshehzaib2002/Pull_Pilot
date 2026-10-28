import { describe, expect, it, vi } from 'vitest';
import { discoverRepositoryRules } from './github-source';
import { HOSTED_DISCOVERY_LIMITS } from './index';

const blobs: Record<string, string> = {
  'sha-claude': '- Every read must always filter `deletedAt`.',
  'sha-service': 'prisma.user.findMany({ where: { deletedAt: null } })',
};
function github(overrides: Record<string, unknown> = {}) {
  return {
    getTree: vi.fn(async () => ({ truncated: false, files: [
      { path: 'CLAUDE.md', blobSha: 'sha-claude', size: 50, mode: '100644' },
      { path: 'src/services/user.ts', blobSha: 'sha-service', size: 60, mode: '100644' },
      { path: 'src/link.ts', blobSha: 'sha-link', size: 10, mode: '120000' },
      { path: 'src/huge.ts', blobSha: 'sha-huge', size: HOSTED_DISCOVERY_LIMITS.maxFileBytes + 1, mode: '100644' },
    ] })),
    getBlob: vi.fn(async (_owner: string, _repo: string, sha: string) => blobs[sha] ?? null),
    listCommitMessages: vi.fn(async () => [{ sha: 'c1', subject: 'fix: charged twice', body: '' }, { sha: 'c2', subject: 'fix: duplicate charge', body: '' },
      { sha: 'c3', subject: 'feat: notes', body: '' }]),
    getCommitFiles: vi.fn(async () => ['src/services/payment.ts']),
    ...overrides,
  };
}
const run = (reader: ReturnType<typeof github>, extra = {}) => discoverRepositoryRules({ github: reader, owner: 'o', repo: 'r', sha: 'base-sha', ...extra });

describe('hosted convention discovery', () => {
  it('reads selected files at the given commit and looks up files only for fix commits', async () => {
    const reader = github();
    const result = await run(reader);
    expect(reader.getTree).toHaveBeenCalledWith('o', 'r', 'base-sha', undefined);
    expect(reader.getBlob.mock.calls.map(call => call[2]).sort()).toEqual(['sha-claude', 'sha-service']);
    expect(reader.getCommitFiles.mock.calls.map(call => call[2]).sort()).toEqual(['c1', 'c2']);
    expect(result.receipt).toMatchObject({ instructions: { files: ['CLAUDE.md'], rules: 1 }, history: { commits: 3, fixCommits: 2 }, incomplete: false });
    expect(result.rules.some(rule => rule.source === 'FIX_HISTORY')).toBe(true);
  });

  it('serves cached blobs from the encrypted cache and stores fresh ones', async () => {
    const reader = github();
    const cache = { get: vi.fn(async (_repo: string, sha: string) => sha === 'sha-claude' ? blobs['sha-claude'] : null), put: vi.fn(async () => {}) };
    await run(reader, { repositoryId: 'repo-1', cache });
    expect(reader.getBlob.mock.calls.map(call => call[2])).toEqual(['sha-service']);
    expect(cache.put).toHaveBeenCalledWith('repo-1', 'sha-service', 'src/services/user.ts', blobs['sha-service']);
  });

  it('keeps going and reports a partial result when GitHub reads fail', async () => {
    const reader = github({ getBlob: vi.fn(async () => { throw new Error('boom'); }), listCommitMessages: vi.fn(async () => { throw new Error('rate limited'); }) });
    const result = await run(reader);
    expect(result.rules).toEqual([]);
    expect(result.receipt.incomplete).toBe(true);
  });

  it('reports a partial result when the tree is missing or truncated', async () => {
    expect((await run(github({ getTree: vi.fn(async () => null) }))).receipt.incomplete).toBe(true);
    expect((await run(github({ getTree: vi.fn(async () => ({ truncated: true, files: [] })) }))).receipt.incomplete).toBe(true);
  });

  it('stops when the review is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(run(github(), { signal: controller.signal })).rejects.toThrow();
  });
});
