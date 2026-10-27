import { describe, it, expect, vi } from 'vitest';
import { createRepositoryInvestigationTools } from './review-investigation-tools';

function fixture(contents: Record<string, string>, options: { preferredPaths?: string[]; knownUnavailablePaths?: string[]; ignore?: string[]; snapshot?: string } = {}) {
  const getFileContent = vi.fn(async (path: string) => contents[path] ?? null);
  const execute = createRepositoryInvestigationTools({ ...options, snapshot: options.snapshot ?? 'a'.repeat(40), ignore: options.ignore ?? [], beforeRead: async () => {},
    getTree: async () => ({ truncated: false, files: Object.entries(contents).map(([path, text]) => ({ path, size: Buffer.byteLength(text), blobSha: 'b'.repeat(40), mode: '100644' })) }), getFileContent });
  const run = async (name: string, args: unknown, maxOutputBytes?: number) => {
    const value = await execute(name, args, new AbortController().signal, { maxOutputBytes: maxOutputBytes ?? 8192 });
    let parsed: any = null;
    try { parsed = JSON.parse(value.content); } catch { /* Fixed diagnostic text has no JSON payload. */ }
    return { ...value, parsed };
  };
  return { run, getFileContent };
}

describe('investigation retrieval under fixed budgets', () => {
  it('reserves downloads for a targeted read after a broad search exhausts its allowance', async () => {
    const contents = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`a${String(i).padStart(2, '0')}.ts`, 'irrelevant();']));
    const f = fixture({ ...contents, 'zz/payment.ts': 'verifyPayment();' });
    const search = await f.run('search_code', { query: 'missing' });
    expect(search.reason).toBe('SOURCE_LIMIT');
    expect(f.getFileContent).toHaveBeenCalledTimes(24);
    const target = await f.run('read_file', { path: 'zz/payment.ts', startLine: 1, endLine: 1 });
    expect(target.parsed.data.lines).toEqual([{ line: 1, text: 'verifyPayment();' }]);
    expect(f.getFileContent).toHaveBeenCalledTimes(25);
  });

  it('finds changed files before unrelated alphabetically earlier files', async () => {
    const contents = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`docs/a${i}.md`, 'irrelevant']));
    const f = fixture({ ...contents, 'src/zz.ts': 'importantContract();' }, { preferredPaths: ['src/zz.ts'] });
    const search = await f.run('search_code', { query: 'importantContract' });
    expect(f.getFileContent.mock.calls[0][0]).toBe('src/zz.ts');
    expect(search.parsed.data.matches[0]).toMatchObject({ path: 'src/zz.ts', line: 1 });
  });

  it('continues file discovery without repeats and binds cursors to the query and snapshot', async () => {
    const contents = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`src/a${i}.ts`, 'code();']));
    const f = fixture(contents), paths: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const value = await f.run('find_files', { query: '.ts', ...(cursor ? { cursor } : {}) });
      paths.push(...value.parsed.data.paths); cursor = value.parsed.data.nextCursor ?? undefined;
      if (page < 2) expect(cursor).toEqual(expect.any(String));
    }
    expect(paths).toHaveLength(65); expect(new Set(paths).size).toBe(65); expect(cursor).toBeUndefined();
    const first = await f.run('find_files', { query: '.ts' });
    expect((await f.run('find_files', { query: 'different', cursor: first.parsed.data.nextCursor })).isError).toBe(true);
    const other = fixture(contents, { snapshot: 'c'.repeat(40) });
    expect((await other.run('find_files', { query: '.ts', cursor: first.parsed.data.nextCursor })).isError).toBe(true);
    expect(f.getFileContent).not.toHaveBeenCalled();
  });

  it('continues match pages within a cached file at exact source lines', async () => {
    const f = fixture({ 'src/large.ts': Array.from({ length: 45 }, (_, i) => `needle(${i});`).join('\n') });
    const first = await f.run('search_code', { query: 'needle' });
    expect(first.parsed.data.matches).toHaveLength(30);
    const second = await f.run('search_code', { query: 'needle', cursor: first.parsed.data.nextCursor });
    expect(second.parsed.data.matches).toHaveLength(15);
    expect(second.parsed.data.matches[0]).toMatchObject({ line: 31, text: 'needle(30);' });
    expect(second.parsed.data.nextCursor).toBeNull();
    expect(f.getFileContent).toHaveBeenCalledOnce();
  });

  it('returns smaller complete-line excerpts when the conversation has little output space left', async () => {
    const source = Array.from({ length: 20 }, (_, i) => `row${i}:` + '界'.repeat(25)).join('\n');
    const f = fixture({ 'src/long.ts': source });
    const first = await f.run('read_file', { path: 'src/long.ts', startLine: 1, endLine: 20 }, 1600);
    expect(Buffer.byteLength(first.content)).toBeLessThanOrEqual(1600);
    expect(first.parsed.data.lines.length).toBeGreaterThan(0);
    expect(first.parsed.data.lines.length).toBeLessThan(20);
    const next = first.parsed.data.nextStartLine;
    expect(next).toBe(first.parsed.data.lines.at(-1).line + 1);
    const second = await f.run('read_file', { path: 'src/long.ts', startLine: next, endLine: 20 }, 1600);
    expect(second.parsed.data.lines[0].line).toBe(next);
    expect(first.parsed.data.lines.every((line: { line: number; text: string }) => line.text === source.split('\n')[line.line - 1])).toBe(true);
    expect(f.getFileContent).toHaveBeenCalledOnce();
  });

  it('discloses known missing frozen bodies without spending retrieval slots on them', async () => {
    const missing = Array.from({ length: 40 }, (_, i) => `a${i}.ts`);
    const f = fixture({ ...Object.fromEntries(missing.map(p => [p, 'unused'])), 'zz.ts': 'needle();' }, { knownUnavailablePaths: missing });
    const search = await f.run('search_code', { query: 'needle' });
    expect(search.parsed.data.matches).toEqual([{ path: 'zz.ts', line: 1, text: 'needle();' }]);
    expect(search.parsed.data.unavailableFiles).toBe(40);
    expect(search.partial).toBe(true);
    expect(f.getFileContent).toHaveBeenCalledTimes(1);
    const read = await f.run('read_file', { path: missing[0] });
    expect(read.parsed.data.unavailable).toBe(true);
    expect(read.partial).toBe(true); expect(f.getFileContent).toHaveBeenCalledTimes(1);
  });

  it('does not expose ignored paths through priority hints or availability metadata', async () => {
    const f = fixture({ 'private/a.ts': 'PRIVATE', 'public.ts': 'needle();' }, { preferredPaths: ['private/a.ts'], knownUnavailablePaths: ['private/a.ts'], ignore: ['private/**'] });
    const search = await f.run('search_code', { query: 'needle' });
    expect(search.content).not.toContain('private/a.ts');
    expect(f.getFileContent).toHaveBeenCalledTimes(1);
  });

  it('keeps long unavailable-path metadata within the page budget and replays cursors after restart', async () => {
    const names = Array.from({ length: 40 }, (_, i) => `src/${'x'.repeat(200)}${i}.ts`);
    const contents = Object.fromEntries(names.map(name => [name, 'value']));
    const f = fixture(contents, { knownUnavailablePaths: names });
    const first = await f.run('find_files', { query: '.ts' });
    expect(Buffer.byteLength(first.content)).toBeLessThanOrEqual(8192);
    expect(first.parsed.data.paths.length).toBeGreaterThan(0);
    expect(first.parsed.data.unavailablePaths).toEqual(first.parsed.data.paths);
    const restarted = fixture(contents, { knownUnavailablePaths: names });
    const second = await restarted.run('find_files', { query: '.ts', cursor: first.parsed.data.nextCursor });
    expect(second.isError).not.toBe(true);
    expect(second.parsed.data.paths.some((p: string) => first.parsed.data.paths.includes(p))).toBe(false);
    const changed = fixture({ ...contents, 'other.ts': 'value' });
    expect((await changed.run('find_files', { query: '.ts', cursor: first.parsed.data.nextCursor })).isError).toBe(true);
  });

  it('does not reset total download limits when following pages or making targeted reads', async () => {
    const f = fixture(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/${String(i).padStart(2, '0')}.ts`, 'value'])));
    await f.run('search_code', { query: 'missing' });
    for (let i = 24; i < 32; i++) {
      const page = await f.run('read_file', { path: `src/${i}.ts` });
      expect(page.parsed.data.lines).toHaveLength(1);
    }
    const exhausted = await f.run('read_file', { path: 'src/32.ts' });
    expect(exhausted.reason).toBe('SOURCE_LIMIT');
    expect(f.getFileContent).toHaveBeenCalledTimes(32);
  });

  it('reserves source bytes for direct reads and discloses oversized lines without fragments', async () => {
    const contents = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`src/${i}.ts`, 'x'.repeat(65536)]));
    const f = fixture(contents);
    const search = await f.run('search_code', { query: 'missing' });
    expect(search.reason).toBe('SOURCE_LIMIT'); expect(f.getFileContent).toHaveBeenCalledTimes(3);
    const read = await f.run('read_file', { path: 'src/4.ts' });
    expect(read.reason).toBe('OUTPUT_LIMIT'); expect(read.parsed.data.lines).toEqual([]);
    expect(read.parsed.data.omittedLine).toBe(1); expect(f.getFileContent).toHaveBeenCalledTimes(4);
    const exhausted = await f.run('read_file', { path: 'src/3.ts' });
    expect(exhausted.reason).toBe('SOURCE_LIMIT'); expect(f.getFileContent).toHaveBeenCalledTimes(4);
  });
});
