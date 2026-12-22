import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CallGraph, type FactsCache, type FileFacts } from './index';
import { changedLinesByFile, changedSymbols } from './diff-symbols';
import { renderCallGraphSection } from './render';
import { buildCallGraphSection } from './section';
import { DiskFactsCache } from './disk-cache';
import { formatContextForPrompt } from '../ai/context-prompt';

const files = [
  { path: 'src/payment.service.ts', source: `export function processPayment(id: string) {\n  return charge(id);\n}\nfunction charge(id: string) { return id; }\nexport class Refunds {\n  issue(id: string) {\n    return id;\n  }\n}\n` },
  { path: 'src/webhook.ts', source: `import { processPayment } from './payment.service';\nexport const handleHook = async (req: any) => {\n  return processPayment(req.id);\n};\n` },
  { path: 'src/routes.ts', source: `import * as svc from './payment.service';\nimport { handleHook } from './webhook';\nrouter.post('/hook', handleHook);\nsvc.processPayment('x');\n` },
  { path: 'src/barrel.ts', source: `export * from './payment.service';\n` },
  { path: 'src/uses-barrel.ts', source: `import { processPayment as pay } from './barrel';\nexport function run() { pay('1'); }\n` },
  { path: 'src/payment.service.test.ts', source: `import { processPayment } from './payment.service';\ndescribe('x', () => { it('y', () => { processPayment('1'); }); });\n` },
  { path: 'src/admin/payment.service.ts', source: `export function processPayment(id: string) {\n  return id;\n}\n` },
  { path: 'src/other.ts', source: `function processPayment() { return 1; }\nprocessPayment();\n` },
];
const graph = () => new CallGraph(files);
const target = (g: CallGraph, p = 'src/payment.service.ts') => g.find(`${p}:processPayment`)[0];

describe('call graph', () => {
  it('finds definitions, including class methods, and resolves qualified lookups', () => {
    const g = graph();
    expect(g.find('Refunds.issue')[0]).toMatchObject({ path: 'src/payment.service.ts', kind: 'method', line: 6 });
    expect(g.find('processPayment').map(s => s.path)).toContain('src/admin/payment.service.ts');
    expect(g.find('src/webhook.ts:handleHook')[0].exported).toBe(true);
  });

  it('finds callers through direct imports, namespaces, barrels and aliases, ignoring unrelated same-name functions', () => {
    const { hits } = graph().callers(target(graph()));
    const where = hits.map(hit => `${hit.path}:${hit.line}`);
    expect(where).toContain('src/webhook.ts:3');
    expect(where).toContain('src/routes.ts:4');
    expect(where).toContain('src/uses-barrel.ts:2');
    expect(where).not.toContain('src/other.ts:2');
    expect(where.some(item => item.startsWith('src/payment.service.test.ts'))).toBe(false);
    expect(hits.find(hit => hit.path === 'src/webhook.ts')).toMatchObject({ in: 'handleHook', kind: 'call', confidence: 'import' });
  });

  it('counts a handler passed as an argument as a reference', () => {
    const hits = graph().callers(graph().find('src/webhook.ts:handleHook')[0]).hits;
    expect(hits).toEqual([expect.objectContaining({ path: 'src/routes.ts', line: 3, kind: 'reference', confidence: 'import' })]);
  });

  it('finds tests that reference the symbol', () => {
    expect(graph().tests(target(graph())).hits).toEqual([{ path: 'src/payment.service.test.ts', line: 2, confidence: 'import' }]);
  });

  it('finds the parallel admin implementation as a sibling', () => {
    const { hits } = graph().siblings(target(graph()));
    expect(hits).toContainEqual(expect.objectContaining({ path: 'src/admin/payment.service.ts', reason: 'parallel-route' }));
  });

  it('flags a copied body as a duplicate', () => {
    const body = `{\n  const a = 1;\n  const b = 2;\n  return a + b;\n}`;
    const g = new CallGraph([{ path: 'a/util.ts', source: `export function total() ${body}` }, { path: 'b/other.ts', source: `export function total() ${body}` }]);
    expect(g.siblings(g.find('a/util.ts:total')[0]).hits[0]).toMatchObject({ path: 'b/other.ts', reason: 'duplicate-body' });
  });

  it('caps lists and says so', () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ path: `src/c${index}.ts`, source: `import { f } from './lib';\nf();\n` }));
    const g = new CallGraph([{ path: 'src/lib.ts', source: 'export function f() { return 1; }' }, ...many]);
    const report = g.report(g.find('f')[0]);
    expect(report.callers).toHaveLength(12);
    expect(report.truncated).toBe(true);
  });

  it('skips files that cannot be parsed or are too large, and never throws', () => {
    const g = new CallGraph([{ path: 'src/broken.ts', source: 'export function ((((( {{{' }, { path: 'src/huge.ts', source: 'x'.repeat(300_000) },
      { path: 'README.md', source: '# hi' }, { path: 'src/ok.ts', source: 'export function ok() {}' }]);
    expect(g.find('ok')).toHaveLength(1);
    expect(g.skipped).toContain('src/huge.ts');
  });

  it('reuses facts by content hash', () => {
    const store = new Map<string, FileFacts>();
    const cache: FactsCache = { get: key => store.get(key), set: (key, value) => void store.set(key, value) };
    const first = new CallGraph(files, cache);
    expect(first.stats).toEqual({ parsed: files.length, cached: 0 });
    const second = new CallGraph(files, cache);
    expect(second.stats).toEqual({ parsed: 0, cached: files.length });
    const edited = new CallGraph(files.map(file => file.path === 'src/other.ts' ? { ...file, source: file.source + '\n' } : file), cache);
    expect(edited.stats).toEqual({ parsed: 1, cached: files.length - 1 });
  });

  it('persists the cache on disk and survives a corrupt file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-cg-'));
    const file = path.join(dir, 'sub', 'cache.json');
    const first = new DiskFactsCache(file);
    new CallGraph(files, first); first.save();
    expect(new CallGraph(files, new DiskFactsCache(file)).stats.parsed).toBe(0);
    fs.writeFileSync(file, '{not json');
    expect(new CallGraph(files, new DiskFactsCache(file)).stats.cached).toBe(0);
    fs.rmSync(dir, { recursive: true });
  });
});

describe('changed symbols and rendering', () => {
  const diff = `diff --git a/src/payment.service.ts b/src/payment.service.ts\n--- a/src/payment.service.ts\n+++ b/src/payment.service.ts\n@@ -1,3 +1,3 @@\n export function processPayment(id: string) {\n-  return old(id);\n+  return charge(id);\n }\n`;

  it('maps hunk lines to the definitions they touch', () => {
    expect(changedLinesByFile(diff).get('src/payment.service.ts')).toEqual([2, 2]);
    expect(changedSymbols(graph(), diff).map(s => s.qualifiedName)).toEqual(['processPayment']);
  });

  it('ignores deleted files and renders a compact capped section', () => {
    const deleted = `diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-gone\n`;
    expect(changedLinesByFile(deleted).size).toBe(0);
    const section = buildCallGraphSection(files, diff);
    expect(section).toContain('processPayment (src/payment.service.ts:1)');
    expect(section).toContain('callers: ');
    expect(section).toContain('tests: src/payment.service.test.ts:2');
    expect(section).toContain('siblings: src/admin/payment.service.ts');
    expect(section.length).toBeLessThanOrEqual(3500);
  });

  it('renders nothing when there are no facts and truncates when over budget', () => {
    expect(buildCallGraphSection([{ path: 'a.ts', source: 'export function lonely() {}' }], diff.replace(/src\/payment\.service\.ts/g, 'a.ts'))).toBe('');
    const g = graph();
    const reports = [g.report(target(g))];
    expect(renderCallGraphSection(reports, 100)).toBe('');
  });

  it('appears in the review prompt only when it fits', () => {
    const callGraph = buildCallGraphSection(files, diff);
    const context = { files: [], droppedPaths: [], treeTruncated: false, incomplete: false, callGraph };
    expect(formatContextForPrompt(context, 20000, diff)).toContain('CALL GRAPH FACTS');
    expect(formatContextForPrompt({ ...context, callGraph: 'x'.repeat(5000) }, 3000, diff)).not.toContain('xxxxx');
  });
});
