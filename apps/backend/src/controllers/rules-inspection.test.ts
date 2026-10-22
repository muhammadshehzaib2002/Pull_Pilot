import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ repository: vi.fn(), rules: vi.fn(), service: vi.fn(),
  gh: { getRepo: vi.fn(), getBranchHeadSha: vi.fn(), getFileContent: vi.fn() } }));
vi.mock('../config/prisma', () => ({ default: { repository: { findFirst: mocks.repository }, repositoryRule: { findMany: mocks.rules } } }));
vi.mock('../services/github-app.service', () => ({ GitHubAppService: { getInstallationService: mocks.service } }));
import { RulesController } from './rules.controller';
import { mockReq, mockRes } from '../test-utils/express-mocks';

beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv('REVIEW_RULE_PACKS_MODE', 'on'); vi.stubEnv('REVIEW_RULE_PACKS_REPOSITORIES', '');
  mocks.repository.mockResolvedValue({ id: 'repo', fullName: 'owner/repo', installation: { githubInstallationId: 10n } });
  mocks.service.mockResolvedValue(mocks.gh);
  mocks.gh.getRepo.mockResolvedValue({ default_branch: 'main' });
  mocks.gh.getBranchHeadSha.mockResolvedValue('pinned-sha');
  mocks.gh.getFileContent.mockResolvedValue('review_rules: {version: 1, builtin_packs: true}');
  mocks.rules.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());
const request = (path = 'src/Main.java') => {
  const req = mockReq({ params: { repoId: 'repo' }, query: { path } });
  req.auth = { userId: 'user', githubId: '1' }; return req;
};
describe('authorized rule inspection', () => {
  it('checks ownership before requesting repository configuration', async () => {
    mocks.repository.mockResolvedValue(null); const res = mockRes();
    await RulesController.inspect(request(), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.service).not.toHaveBeenCalled(); expect(mocks.rules).not.toHaveBeenCalled();
  });
  it('resolves saved config at a pinned default-branch commit without a provider', async () => {
    const res = mockRes(); await RulesController.inspect(request(), res);
    expect(mocks.gh.getFileContent).toHaveBeenCalledWith('owner', 'repo', '.aipr.yml', 'pinned-sha');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ref: 'pinned-sha', configurationSource: 'default-branch',
      files: [expect.objectContaining({ path: 'src/Main.java', packIds: ['java'] })] }));
  });
  it('rejects path traversal without a privileged lookup', async () => {
    const res = mockRes(); await RulesController.inspect(request('../private'), res);
    expect(res.status).toHaveBeenCalledWith(400); expect(mocks.service).not.toHaveBeenCalled();
  });
  it('surfaces invalid saved selectors rather than broadening scope', async () => {
    mocks.gh.getFileContent.mockResolvedValue('review_rules: {version: 2}');
    const res = mockRes(); await RulesController.inspect(request(), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
  it('does not fall back to an unpinned branch when GitHub cannot resolve its commit', async () => {
    mocks.gh.getBranchHeadSha.mockResolvedValue(null);
    const res = mockRes(); await RulesController.inspect(request(), res);
    expect(res.status).toHaveBeenCalledWith(503); expect(mocks.gh.getFileContent).not.toHaveBeenCalled();
  });
});
