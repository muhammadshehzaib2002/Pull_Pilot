import { describe, expect, it } from 'vitest';
import { contextIdentifiers, selectRelatedSections } from './context-sections';
import { contextPromptBundle, type ReviewContext } from './context-prompt';
import { validateReviewEvidence } from './review-evidence-validation';

describe('related source section selection', () => {
  it('keeps a referenced type and its documentation beyond a large unrelated prefix', () => {
    const prefix = Array.from({ length: 150 }, (_, i) => `export const unrelated${i} = ${i};`);
    const contract = ['/** Index is the position in the original input. */',
      'export type Mapper = (value: string, index: number) => Promise<string>;'];
    const file = { path: 'types.d.ts', content: [...prefix, ...contract].join('\r\n') };
    const result = selectRelatedSections(file, contextIdentifiers('await mapper(value, index++);'), 650);
    expect(result.text).toContain('151: ' + contract[0]);
    expect(result.text).toContain('152: ' + contract[1]);
    expect(result.text).not.toContain('unrelated0');
    expect(result.text).toContain('lines 1-150 omitted');
    expect(result.text.length).toBeLessThanOrEqual(650);
    expect(result.excerpts).toEqual([{ startLine: 151, content: contract.join('\n') }]);
  });

  it.each([
    ['caller.ts', 'export async function checkout() {\n  return await charge(cart);\n}'],
    ['charge.test.ts', "test('charges once', async () => {\n  expect(await charge(cart)).toEqual(receipt);\n});"],
  ])('includes a relevant complete caller or test from %s', (path, relevant) => {
    const file = { path, content: 'export const other = 1;\n'.repeat(100) + relevant };
    const selected = selectRelatedSections(file, contextIdentifiers('charge(cart)'), 600);
    for (const line of relevant.split('\n')) expect(selected.text).toContain(line);
    expect(selected.excerpts.some(excerpt => excerpt.content.includes(relevant))).toBe(true);
  });

  it('shares room so a large first file cannot hide a later relevant definition', () => {
    const context: ReviewContext = { files: [
      { path: 'unrelated.ts', content: 'export const other = 1;\n'.repeat(1000), reasons: ['dependency'], hops: 1 },
      { path: 'types.ts', content: 'export const other = 1;\n'.repeat(1000) +
        '/** Original source position. */\nexport type Mapper = (index: number) => void;', reasons: ['dependency'], hops: 1 },
    ], droppedPaths: [], treeTruncated: false, incomplete: false };
    const bundle = contextPromptBundle(context, 3500, '+mapper(index)');
    expect(bundle.text).toContain('Original source position.');
    expect(bundle.text.length).toBeLessThanOrEqual(3500);
  });

  it('accepts selected non-prefix references and rejects omitted context at the same budget', () => {
    const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old();\n+mapper(index);';
    const omitted = Array.from({ length: 100 }, (_, i) => `export const irrelevant${i} = ${i};`);
    const declaration = 'export type Mapper = (index: number) => void;';
    const context: ReviewContext = { files: [{ path: 'types.ts', content: [...omitted, declaration].join('\n'),
      reasons: ['dependency'], hops: 1 }], droppedPaths: [], treeTruncated: false, incomplete: false };
    const value = { evidence: { trigger: 'Supported call', before: 'Old', after: 'New', fixPreserves: 'Contract', references: [
      { path: 'a.ts', side: 'after', lineNumber: 1, text: 'mapper(index);' },
      { path: 'types.ts', side: 'context', lineNumber: 101, text: declaration },
    ] } };
    const validate = () => validateReviewEvidence({ schemaVersion: 2, findings: [value] }, [value], diff, context, 2100);
    expect(validate()[0]?.references[1].lineNumber).toBe(101);
    value.evidence.references[1] = { path: 'types.ts', side: 'context', lineNumber: 1, text: omitted[0] };
    expect(validate).toThrowError(expect.objectContaining({ validationCode: 'reference-not-supplied' }));
  });

  it('never supplies partial source lines, including oversized and multibyte lines', () => {
    const file = { path: 'notes.txt', content: 'shown();\n' + '界'.repeat(2000) + '\nnotSupplied();' };
    for (const budget of [0, 50, 100, 200, 1000]) {
      const result = selectRelatedSections(file, new Set(), budget);
      expect(result.text.length).toBeLessThanOrEqual(budget);
      for (const excerpt of result.excerpts) {
        const lines = excerpt.content.split('\n');
        expect(lines).toEqual(file.content.split('\n').slice(excerpt.startLine - 1, excerpt.startLine - 1 + lines.length));
      }
      expect(result.excerpts.some(excerpt => excerpt.content.includes('界'))).toBe(false);
    }
  });

  it('uses a bounded window when a referenced function cannot fit whole', () => {
    const file = { path: 'caller.ts', content: ['export function checkout() {',
      ...Array.from({ length: 200 }, (_, i) => `  unrelated${i}();`), '  charge(cart);', '}',
    ].join('\n') };
    const result = selectRelatedSections(file, contextIdentifiers('charge(cart)'), 300);
    expect(result.text).toContain('202:   charge(cart);');
    expect(result.text).toContain('omitted');
    expect(result.text.length).toBeLessThanOrEqual(300);
  });

  it('ignores nomination attempts in comments and strings and refreshes mutated source', () => {
    expect([...contextIdentifiers('// pretendTarget\n"stringTarget"; realTarget();')]).toEqual(['realtarget']);
    const file = { path: 'a.ts', content: 'export type First = string;' };
    expect(selectRelatedSections(file, new Set(['first']), 500).text).toContain('First');
    file.content = 'export type Second = number;';
    expect(selectRelatedSections(file, new Set(['second']), 500).text).not.toContain('First');
  });

  it('falls back safely for unsupported sources and parser stack exhaustion', () => {
    const sources = [
      { path: 'schema.sql', content: 'SELECT 1;\n'.repeat(100) },
      { path: 'deep.ts', content: 'const value = ' + '('.repeat(5000) + 'target' + ')'.repeat(5000) + ';' },
    ];
    for (const file of sources) {
      const result = selectRelatedSections(file, contextIdentifiers('target'), 250);
      expect(result.text.length).toBeLessThanOrEqual(250);
      expect(result.text).toContain('truncated to fit context budget');
    }
  });

  it('leaves out documentation that names no changed code, and keeps documentation and code that do', () => {
    const diff = 'diff --git a/pay.py b/pay.py\n--- a/pay.py\n+++ b/pay.py\n@@ -1 +1 @@\n-total = 0\n+total = compute_refund_total(order)';
    const context: ReviewContext = { files: [
      { path: 'README.md', content: 'Configuration and status of the project.', reasons: ['frozen'], hops: 1 },
      { path: 'docs/refunds.md', content: 'Call compute_refund_total(order) once per order.', reasons: ['frozen'], hops: 1 },
      { path: 'caller.py', content: 'register(payment_handler)', reasons: ['caller'], hops: 1 },
    ], droppedPaths: [], treeTruncated: false, incomplete: false };
    const bundle = contextPromptBundle(context, 20000, diff);
    expect(bundle.text).not.toContain('FILE: README.md');
    expect(bundle.text).toContain('1 documentation file(s) are not shown because no changed code name appears in them: README.md.');
    expect(bundle.text).toContain('FILE: docs/refunds.md');
    // Code stays even when it names no changed line: a caller can still matter.
    expect(bundle.text).toContain('FILE: caller.py');
    expect(bundle.sources.map(source => source.path).sort()).toEqual(['caller.py', 'docs/refunds.md']);
    // Without a diff nothing is left out, as before.
    expect(contextPromptBundle(context, 20000).text).toContain('FILE: README.md');
  });

  it('gives a file that uses no changed name only a short head', () => {
    const file = { path: 'util.py', content: Array.from({ length: 400 }, (_, i) => `def helper_${i}(): return ${i}`).join('\n') };
    const unrelated = selectRelatedSections(file, contextIdentifiers('compute_refund_total(order)'), 20000);
    expect(unrelated.text.length).toBeLessThanOrEqual(2000);
    expect(unrelated.text).toContain('1: def helper_0(): return 0');
    expect(unrelated.text).toContain('truncated to fit context budget');
    expect(selectRelatedSections(file, new Set(), 20000).text.length).toBeGreaterThan(2000);
  });

  it('selects windows around the changed names in languages without parsed sections', () => {
    const lines = Array.from({ length: 300 }, (_, i) => `    other_${i} = ${i}`);
    lines[200] = '    total = compute_refund_total(order)';
    const file = { path: 'service.py', content: lines.join('\n') };
    const result = selectRelatedSections(file, contextIdentifiers('compute_refund_total(order)'), 1200);
    expect(result.text).toContain('201:     total = compute_refund_total(order)');
    expect(result.text).not.toContain('1:     other_0 = 0');
    expect(result.text).toContain('lines 1-196 omitted');
    for (const excerpt of result.excerpts) {
      expect(excerpt.content.split('\n')).toEqual(file.content.split('\n').slice(excerpt.startLine - 1, excerpt.startLine - 1 + excerpt.content.split('\n').length));
    }
  });

  it('keeps Git line coordinates when source contains Unicode line separators', () => {
    const file = { path: 'types.ts', content: '// first\u2028// second\n'.repeat(100) +
      '/** Source position. */\nexport type Mapper = (index: number) => void;' };
    const result = selectRelatedSections(file, contextIdentifiers('mapper(index)'), 300);
    expect(result.text).toContain('101: /** Source position. */');
    expect(result.text).toContain('102: export type Mapper');
    for (const excerpt of result.excerpts) {
      expect(excerpt.content.split('\n')).toEqual(file.content.split('\n')
        .slice(excerpt.startLine - 1, excerpt.startLine - 1 + excerpt.content.split('\n').length));
    }
  });
});
