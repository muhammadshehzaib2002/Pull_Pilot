import { describe, expect, it, vi } from 'vitest';
import { buildReviewContext } from '../context-builder';
import type { GitHubService } from '../github.service';
import type { RepositoryContextCache } from '../repository-context-cache.service';
import { formatContextForPrompt } from '../ai/context-prompt';

const sources: Record<string, string> = {
  'src/pay.ts': 'export function processPayment(id: string) {\n  return id.trim();\n}\n',
  'src/hook.ts': "import { processPayment } from './pay';\nexport function onHook() {\n  return processPayment('a');\n}\n",
  'src/pay.test.ts': "import { processPayment } from './pay';\nit('pays', () => { processPayment('1'); });\n",
};
const diff = 'diff --git a/src/pay.ts b/src/pay.ts\n--- a/src/pay.ts\n+++ b/src/pay.ts\n@@ -1,3 +1,3 @@\n export function processPayment(id: string) {\n-  return id;\n+  return id.trim();\n }\n';

function input(over: { diff?: string } = {}) {
  const gh = {
    getTree: vi.fn(async () => ({ files: Object.keys(sources).map(path => ({ path, blobSha: path, size: sources[path].length, mode: '100644' })), truncated: false })),
    getBlob: vi.fn(async (_o: string, _r: string, sha: string) => sources[sha] ?? null),
    getFileContent: vi.fn(async () => null as string | null),
  };
  const rows = new Map<string, string>();
  const cache = { get: async (_r: string, sha: string) => rows.get(sha) ?? null, put: async (_r: string, sha: string, _p: string, c: string) => { rows.set(sha, c); } };
  const imports = new Map();
  return { ghService: gh as unknown as GitHubService, owner: 'o', repo: 'r', repositoryId: 'id', headSha: 'sha', changedPaths: ['src/pay.ts'],
    config: { enabled: true, max_files: 25, max_hops: 2, max_tokens: 30_000 }, cache: cache as unknown as RepositoryContextCache,
    importCache: { getMany: async () => new Map(imports), put: async (_r: string, sha: string, value: unknown) => { imports.set(sha, value); } }, ...over };
}

describe('review context call graph section', () => {
  it('lists callers and tests of the changed function, and reaches the prompt', async () => {
    const context = await buildReviewContext(input({ diff }) as never);
    expect(context?.callGraph).toContain('processPayment (src/pay.ts:1)');
    expect(context?.callGraph).toContain('src/hook.ts:3');
    expect(context?.callGraph).toContain('src/pay.test.ts');
    expect(formatContextForPrompt(context, 30_000, diff)).toContain('CALL GRAPH FACTS');
  });
  it('adds nothing without a diff', async () => {
    expect((await buildReviewContext(input() as never))?.callGraph).toBeUndefined();
  });
});
