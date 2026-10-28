import { beforeEach, describe, expect, it, vi } from 'vitest';
const { listCommits, getCommit } = vi.hoisted(() => ({ listCommits: vi.fn(), getCommit: vi.fn() }));
vi.mock('@octokit/rest', () => ({ Octokit: vi.fn(function (this: any) { this.repos = { listCommits, getCommit }; }) }));
import { GitHubService } from './github.service';

const item = (index: number, parents = 1) => ({ sha: `c${index}`, parents: Array.from({ length: parents }, () => ({})), commit: { message: `fix: item ${index}\n\nbody ${index}` } });

describe('GitHubService commit history for rule discovery', () => {
  beforeEach(() => vi.resetAllMocks());

  it('returns subjects and bodies at the given commit, skipping merges', async () => {
    listCommits.mockResolvedValueOnce({ data: [item(1), item(2, 2), item(3)] });
    const commits = await new GitHubService('unused-fixture-value').listCommitMessages('o', 'r', 'base-sha', 10);
    expect(commits).toEqual([{ sha: 'c1', subject: 'fix: item 1', body: 'body 1' }, { sha: 'c3', subject: 'fix: item 3', body: 'body 3' }]);
    expect(listCommits).toHaveBeenCalledWith(expect.objectContaining({ owner: 'o', repo: 'r', sha: 'base-sha', per_page: 100, page: 1 }));
  });

  it('pages with a fixed page size and stops at the maximum', async () => {
    listCommits.mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, index) => item(index)) })
      .mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, index) => item(100 + index)) });
    const commits = await new GitHubService('unused-fixture-value').listCommitMessages('o', 'r', 'sha', 150);
    expect(commits).toHaveLength(150);
    expect(listCommits.mock.calls.map(call => [call[0].page, call[0].per_page])).toEqual([[1, 100], [2, 100]]);
  });

  it('lists the files one commit changed', async () => {
    getCommit.mockResolvedValueOnce({ data: { files: [{ filename: 'src/a.ts' }, { filename: 'src/b.ts' }] } });
    expect(await new GitHubService('unused-fixture-value').getCommitFiles('o', 'r', 'c1')).toEqual(['src/a.ts', 'src/b.ts']);
    getCommit.mockResolvedValueOnce({ data: {} });
    expect(await new GitHubService('unused-fixture-value').getCommitFiles('o', 'r', 'c2')).toEqual([]);
  });
});
