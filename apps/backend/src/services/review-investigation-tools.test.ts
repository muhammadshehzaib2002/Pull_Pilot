import { describe, it, expect, vi } from 'vitest';
import { createReviewInvestigationTools, repositorySourceReader } from './review-investigation-tools';

const headSha = 'a'.repeat(40);
function fixture(contents: Record<string, string>, options: { ignore?: string[]; truncated?: boolean; modes?: Record<string, string> } = {}) {
  const github = {
    getTree: vi.fn(async () => ({ truncated: options.truncated ?? false, files: Object.entries(contents).map(([path, value]) =>
      ({ path, size: Buffer.byteLength(value), mode: options.modes?.[path] ?? '100644', blobSha: 'b'.repeat(40) })) })),
    getFileContent: vi.fn(async (_owner: string, _repo: string, path: string) => contents[path] ?? null),
  };
  const beforeRead = vi.fn(async () => {});
  const execute = createReviewInvestigationTools({ github, owner: 'owner', repo: 'repo', headSha, ignore: options.ignore ?? [], beforeRead });
  const run = (name: string, args: unknown) => execute(name, args, new AbortController().signal);
  return { run, execute, github, beforeRead };
}
describe('exact-HEAD investigation tools', () => {
  it('finds, searches and reads non-JS contracts and tests with exact line numbers', async () => {
    const f = fixture({ 'db/schema.prisma': 'model User {\n id String\n}', 'api/pay.py': 'def pay():\n  return None\n' });
    expect(JSON.parse((await f.run('find_files', { query: 'schema' })).content).data.paths).toEqual(['db/schema.prisma']);
    expect(JSON.parse((await f.run('search_code', { query: 'return', pathPrefix: 'api' })).content).data.matches).toEqual([{ path: 'api/pay.py', line: 2, text: '  return None' }]);
    expect(JSON.parse((await f.run('read_file', { path: 'db/schema.prisma', startLine: 2, endLine: 2 })).content).data.lines).toEqual([{ line: 2, text: ' id String' }]);
    expect(f.github.getTree.mock.calls[0]).toEqual(['owner', 'repo', headSha, expect.any(AbortSignal)]);
    expect(f.github.getFileContent.mock.calls.every(call => (call as unknown[])[3] === headSha)).toBe(true);
    expect(f.beforeRead).toHaveBeenCalledTimes(3);
  });
  it('never fetches ignored, sensitive, hidden, symlink, submodule, oversized or external paths', async () => {
    const excluded = ['private/pay.ts', '.env.json', 'secrets.json', 'x/credentials.json', 'x/private.key', 'node_modules/a.ts', '.git/a.ts', 'link.ts', 'module.ts', 'big.ts'];
    const f = fixture(Object.fromEntries(excluded.map(path => [path, path === 'big.ts' ? 'x'.repeat(65537) : 'PRIVATE'])),
      { ignore: ['private/**'], modes: { 'link.ts': '120000', 'module.ts': '160000' } });
    for (const path of [...excluded, '../other-repo/a.ts', 'C:\\secret.ts', '/etc/passwd', 'https://attacker/a.ts']) {
      expect((await f.run('read_file', { path })).isError).toBe(true);
    }
    expect(JSON.parse((await f.run('find_files', { query: '.ts' })).content).data.paths).toEqual([]);
    expect(f.github.getFileContent).not.toHaveBeenCalled();
  });
  it('uses literal search and discloses incomplete no-match results and truncated inventory', async () => {
    const f = fixture(Object.fromEntries(Array.from({ length: 34 }, (_, i) => [`file${i}.ts`, 'value'])));
    const result = await f.run('search_code', { query: '.*' });
    expect(result).toMatchObject({ partial: true, reason: 'SOURCE_LIMIT' });
    expect(JSON.parse(result.content).data.matches).toEqual([]);
    expect(f.github.getFileContent).toHaveBeenCalledTimes(24);
    const partial = fixture({ 'a.ts': 'x' }, { truncated: true });
    expect(await partial.run('find_files', { query: 'a' })).toMatchObject({ partial: true, reason: 'TREE_PARTIAL' });
  });
  it('bounds response bytes without fabricating partial source lines', async () => {
    const f = fixture({ 'large.ts': 'x'.repeat(12000) });
    const result = await f.run('read_file', { path: 'large.ts' });
    expect(result).toMatchObject({ partial: true, reason: 'OUTPUT_LIMIT' });
    expect(Buffer.byteLength(result.content)).toBeLessThan(8192);
    expect(JSON.parse(result.content).data.lines).toEqual([]);
    expect((await f.run('read_file', { path: 'large.ts', startLine: 0 })).isError).toBe(true);
  });
  it('stops before I/O on cancellation or access revocation and does not echo upstream errors', async () => {
    const f = fixture({ 'a.ts': 'x' });
    const abort = new AbortController(); abort.abort();
    await expect(f.execute('read_file', { path: 'a.ts' }, abort.signal)).rejects.toThrow();
    expect(f.github.getTree).not.toHaveBeenCalled();
    f.beforeRead.mockRejectedValueOnce(new Error('access revoked'));
    await expect(f.run('find_files', { query: 'a' })).rejects.toThrow('access revoked');
    expect(f.github.getTree).not.toHaveBeenCalled();
    f.github.getFileContent.mockRejectedValueOnce(new Error('PRIVATE_TOKEN_SOURCE'));
    const result = await f.run('read_file', { path: 'a.ts' });
    expect(result.isError).toBe(true);
    expect(result.content).not.toContain('PRIVATE_TOKEN_SOURCE');
  });
});

describe('definition lookup reader', () => {
  const files: Record<string, string> = { 'objects/plugin.php': '<?php class Plugin {}', 'objects/list.php': '<?php', '.env': 'SECRET=1',
    'config/secrets.php': '<?php $key = 1;', 'vendor/lib.php': '<?php', '.github/x.php': '<?php', 'gen/out.php': '<?php', 'logo.png': 'x' };
  const reader = (beforeRead = vi.fn(async () => {})) => {
    const getTree = vi.fn(async () => ({ truncated: false, files: Object.entries(files).map(([path, value]) =>
      ({ path, size: Buffer.byteLength(value), mode: '100644', blobSha: 'b'.repeat(40) })) }));
    const getFileContent = vi.fn(async (path: string) => files[path] ?? null);
    return { getTree, getFileContent, beforeRead, open: repositorySourceReader({ ignore: ['gen/**'], preferredPaths: ['objects/list.php', '.env'],
      beforeRead, getTree, getFileContent }) };
  };
  it('lists only readable source, with the same secret, ignore and hidden-path rules, once', async () => {
    const r = reader();
    const source = (await r.open())!;
    expect(source.paths.sort()).toEqual(['objects/list.php', 'objects/plugin.php']);
    expect(source.preferredPaths).toEqual(['objects/list.php']);
    await r.open();
    expect(r.getTree).toHaveBeenCalledTimes(1);
    expect(await source.read('.env')).toBeNull();
    expect(await source.read('objects/plugin.php')).toBe(files['objects/plugin.php']);
    expect(r.getFileContent).toHaveBeenCalledTimes(1);
  });
  it('checks access before every read and returns nothing when the tree is unavailable', async () => {
    const r = reader();
    const source = (await r.open())!;
    await source.read('objects/plugin.php');
    expect(r.beforeRead).toHaveBeenCalledTimes(2);
    const blocked = reader(vi.fn(async () => { throw new Error('revoked'); }));
    await expect(blocked.open()).rejects.toThrow('revoked');
    const missing = repositorySourceReader({ ignore: [], beforeRead: async () => {}, getTree: async () => null, getFileContent: async () => null });
    expect(await missing()).toBeNull();
  });
});
