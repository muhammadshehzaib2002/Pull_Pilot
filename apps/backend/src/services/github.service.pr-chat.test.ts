import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  getIssueComment: vi.fn(), getReviewComment: vi.fn(), listReviewComments: vi.fn(),
  getPermission: vi.fn(), createReply: vi.fn(),
}));
vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn(function (this: any) {
    this.issues = { getComment: m.getIssueComment };
    this.pulls = { getReviewComment: m.getReviewComment, listReviewComments: m.listReviewComments, createReplyForReviewComment: m.createReply };
    this.repos = { getCollaboratorPermissionLevel: m.getPermission };
  }),
}));

import { GitHubService } from './github.service';
import { ConfigService } from './config.service';
import { redactSecretsInText } from './security/probes/secrets';

const gh = new GitHubService('token');
const user = { id: 42, login: 'alice', type: 'User' };

beforeEach(() => vi.clearAllMocks());

describe('GitHubService PR chat methods', () => {
  it('reads a PR conversation comment with its PR number and author', async () => {
    m.getIssueComment.mockResolvedValue({ data: { id: 1001, body: 'hi', user, created_at: 't',
      issue_url: 'https://api.github.com/repos/acme/api/issues/9' } });
    expect(await gh.getPrChatComment('acme', 'api', 'ISSUE', 1001)).toEqual({ id: '1001', body: 'hi', authorId: '42', authorLogin: 'alice',
      authorType: 'User', viaApp: false, createdAt: 't', pullNumber: 9 });
  });

  it('reads a review comment with its thread root and location, and flags App-created comments', async () => {
    m.getReviewComment.mockResolvedValue({ data: { id: 2002, in_reply_to_id: 3003, body: 'q', user, created_at: 't', path: 'a.ts', line: 4,
      original_line: 3, diff_hunk: '@@', performed_via_github_app: { id: 1 }, pull_request_url: 'https://api.github.com/repos/acme/api/pulls/9' } });
    expect(await gh.getPrChatComment('acme', 'api', 'REVIEW', 2002)).toMatchObject({ id: '2002', inReplyToId: '3003', path: 'a.ts',
      line: 4, viaApp: true, pullNumber: 9 });
  });

  it('reports a deleted comment as null but never hides other failures', async () => {
    m.getIssueComment.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { status: 404 }));
    expect(await gh.getPrChatComment('acme', 'api', 'ISSUE', 1)).toBeNull();
    m.getIssueComment.mockRejectedValueOnce(Object.assign(new Error('secret upstream body'), { status: 500 }));
    await expect(gh.getPrChatComment('acme', 'api', 'ISSUE', 1)).rejects.toThrow('Failed to retrieve comment from GitHub API');
  });

  it('collects one review thread, oldest first, keeping the newest entries', async () => {
    m.listReviewComments.mockResolvedValue({ data: [
      { id: 3003, body: 'root', user, created_at: '1' }, { id: 4000, body: 'other thread', user, created_at: '2' },
      { id: 3005, in_reply_to_id: 3003, body: 'b', user, created_at: '4' }, { id: 3004, in_reply_to_id: 3003, body: 'a', user, created_at: '3' },
    ] });
    expect((await gh.listReviewThread('acme', 'api', 9, '3003', 2)).map(c => c.body)).toEqual(['a', 'b']);
  });

  it('returns the effective role including maintain, and replies inside a review thread', async () => {
    m.getPermission.mockResolvedValue({ data: { permission: 'write', role_name: 'maintain', user: { id: 42 } } });
    expect(await gh.getUserRepositoryPermission('acme', 'api', 'alice')).toEqual({ userId: '42', permission: 'write', roleName: 'maintain' });
    m.createReply.mockResolvedValue({ data: { id: 5000, html_url: 'u' } });
    expect(await gh.replyToReviewComment('acme', 'api', 9, 3003, 'body')).toEqual({ ok: true, id: '5000', url: 'u' });
    expect(m.createReply).toHaveBeenCalledWith(expect.objectContaining({ pull_number: 9, comment_id: 3003, body: 'body' }));
    m.createReply.mockRejectedValue(Object.assign(new Error('x'), { status: 422 }));
    expect(await gh.replyToReviewComment('acme', 'api', 9, 3003, 'body')).toMatchObject({ ok: false, failure: 'REJECTED' });
  });
});

describe('.aipr.yml chat opt-out', () => {
  it('accepts chat: false and chat.enabled, and leaves chat enabled otherwise', () => {
    expect(ConfigService.parseConfigYaml('chat: false').chat).toEqual({ enabled: false });
    expect(ConfigService.parseConfigYaml('chat:\n  enabled: false').chat).toEqual({ enabled: false });
    expect(ConfigService.parseConfigYaml('chat:\n  enabled: true').chat).toEqual({ enabled: true });
    expect(ConfigService.parseConfigYaml('chat: "off"').chat).toBeUndefined();
    expect(ConfigService.parseConfigYaml('summarize: true').chat).toBeUndefined();
  });
});

describe('redactSecretsInText', () => {
  it('masks known credential formats and private key blocks but keeps ordinary text', () => {
    const text = [
      'aws AKIAABCDEFGHIJKLMNOP here', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'url https://user:hunter2pass@example.com/x', '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----', 'plain words stay',
    ].join('\n');
    const out = redactSecretsInText(text);
    for (const secret of ['AKIAABCDEFGHIJKLMNOP', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'hunter2pass', 'MIIabc']) expect(out).not.toContain(secret);
    expect(out).toContain('plain words stay');
    expect(redactSecretsInText('password = "changeme"')).toBe('password = "changeme"');
  });
});
