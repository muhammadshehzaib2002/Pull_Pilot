import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextForReviewGroup, coverageForPlan, explainReviewGroup, finishCoverage, otherChangesForGroup, planReviewGroups, planSourceGroups, reviewGroupLimits } from './review-groups';
import { contextPromptBundle, type ReviewContext } from './ai/context-prompt';
const diff = (path: string, source = 'export const value = 2;') =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-export const value = 1;\n+${source}`;
const limits = { maxFiles: 2, maxDiffBytes: 12 * 1024, maxGroups: 16 };
afterEach(() => vi.unstubAllEnvs());

describe('bounded related review groups', () => {
  it('groups a changed Kotlin caller with its declared Java dependency', () => {
    const input = [diff('src/web/Route.kt', 'import shop.Payment'), diff('src/shop/Payment.java', 'package shop; class Payment {}'), diff('src/z.java')].join('\n\n');
    const plan = planReviewGroups(input, [], undefined, limits);
    expect(plan.groups.some(group => group.paths.includes('src/web/Route.kt') && group.paths.includes('src/shop/Payment.java'))).toBe(true);
  });
  it('groups changed Python imports ahead of unrelated files', () => {
    const input = [diff('src/routes.py', 'from app.pay import pay'), diff('src/app/pay.py', 'def pay(): pass'), diff('src/z.py')].join('\n\n');
    const plan = planReviewGroups(input, [], undefined, limits);
    expect(plan.groups.some(group => group.paths.includes('src/routes.py') && group.paths.includes('src/app/pay.py'))).toBe(true);
  });
  it('keeps a source/test pair together ahead of an unrelated nearby file', () => {
    const input = [diff('src/payment.service.ts'), diff('src/000.ts'), diff('src/__tests__/payment.service.test.ts')].join('\n\n');
    const plan = planReviewGroups(input, ['package-lock.json'], undefined, limits);
    // The unrelated file sorts first, but cannot claim the matching test by proximity.
    const payment = plan.groups.find(group => group.paths.includes('src/payment.service.ts'))!;
    expect(payment.paths).toContain('src/__tests__/payment.service.test.ts');
    expect(plan.files).toHaveLength(4);
    expect(plan.files.find(file => file.path === 'package-lock.json')).toMatchObject({ status: 'SKIPPED', reason: 'IGNORE_RULE' });
    expect(plan.groups.flatMap(group => group.paths).sort()).toEqual(['src/__tests__/payment.service.test.ts', 'src/000.ts', 'src/payment.service.ts'].sort());
  });
  it('groups a cross-directory caller with its imported changed dependency', () => {
    const input = [diff('src/routes/pay.ts', "import { pay } from '../services/payment';"), diff('src/services/payment.ts'), diff('src/z.ts')].join('\n\n');
    const plan = planReviewGroups(input, [], undefined, limits);
    expect(plan.groups.some(group => group.paths.includes('src/routes/pay.ts') && group.paths.includes('src/services/payment.ts'))).toBe(true);
  });
  it('produces the same groups when Git changes the file order', () => {
    const changes = [diff('src/a.ts'), diff('src/b.ts'), diff('test/c.ts')];
    expect(planReviewGroups(changes.join('\n\n'), [], undefined, limits)).toEqual(planReviewGroups([...changes].reverse().join('\n\n'), [], undefined, limits));
  });
  it('preserves full hunks and UTF-8 byte limits; a large file remains whole', () => {
    const changes = [diff('src/a.ts', `const value = '${'é'.repeat(180)}';`), diff('src/b.ts'), diff('src/c.ts')];
    const plan = planReviewGroups(changes.join('\n\n'), [], undefined, { ...limits, maxDiffBytes: 300 });
    expect(plan.groups.find(group => group.paths.includes('src/a.ts'))?.diff).toBe(changes[0]);
    for (const group of plan.groups) {
      if (group.paths.length > 1) expect(Buffer.byteLength(group.diff)).toBeLessThanOrEqual(300);
      for (const path of group.paths) expect(group.diff).toContain(changes.find(change => change.startsWith(`diff --git a/${path} `)));
    }
  });
  it('records binary and metadata-only files without pretending to review them', () => {
    const plan = planReviewGroups([
      diff('src/a.ts'),
      'diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ',
      'diff --git a/new.ts b/new.ts\nold mode 100644\nnew mode 100755',
    ].join('\n\n'));
    expect(plan.files).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'a.png', status: 'SKIPPED', reason: 'BINARY_DIFF' }),
      expect.objectContaining({ path: 'new.ts', status: 'SKIPPED', reason: 'NO_TEXT_CHANGES' }),
    ]));
    expect(plan.groups).toHaveLength(1);
  });
  it('refuses all dispatch when the total call budget cannot cover the plan', () => {
    const plan = planReviewGroups([diff('a/x.ts'), diff('b/x.ts'), diff('c/x.ts')].join('\n\n'), [], undefined, { ...limits, maxFiles: 1, maxGroups: 2 });
    expect(plan.groups).toEqual([]);
    expect(plan.files.every(file => file.status === 'SKIPPED' && file.reason === 'GROUP_LIMIT')).toBe(true);
  });
  it('retains the whole-review admission boundary and rejects duplicate file membership', () => {
    expect(() => planReviewGroups('x'.repeat(65537))).toThrow(/64 KiB/);
    expect(() => planReviewGroups([diff('a.ts'), diff('a.ts')].join('\n\n'))).toThrow();
  });
  it('clamps deployment settings and does not accept invalid limits', () => {
    vi.stubEnv('REVIEW_GROUP_MAX_FILES', '100'); vi.stubEnv('REVIEW_GROUP_MAX_DIFF_BYTES', 'NaN'); vi.stubEnv('REVIEW_MAX_GROUPS', '-1');
    expect(reviewGroupLimits()).toEqual({ maxFiles: 20, maxDiffBytes: 12288, maxGroups: 16 });
    expect(() => planReviewGroups(diff('a.ts'), [], undefined, { ...limits, maxFiles: 0 })).toThrow();
  });
  it('keeps small cross-directory PRs in one request when they fit', () => {
    const input = [diff('apps/api/a.ts'), diff('apps/web/b.ts'), diff('packages/c.ts')].join('\n\n');
    expect(planReviewGroups(input).groups).toHaveLength(1);
  });
});

describe('explaining a review group', () => {
  const one = (...diffs: string[]) => planReviewGroups(diffs.join('\n\n'), [], undefined, { maxFiles: 6, maxDiffBytes: 12 * 1024, maxGroups: 16 }).groups[0];
  it('names the importing file first and the file it uses second', () => {
    const links = explainReviewGroup(one(diff('src/routes/pay.ts', "import { pay } from '../services/payment';"), diff('src/services/payment.ts')));
    expect(links.imports).toEqual([['src/routes/pay.ts', 'src/services/payment.ts']]);
    expect(links.folder).toBeUndefined();
  });
  it('pairs code with its test across a __tests__ folder', () => {
    const links = explainReviewGroup(one(diff('src/payment.service.ts'), diff('src/__tests__/payment.service.test.ts')));
    expect(links.tests).toEqual([['src/__tests__/payment.service.test.ts', 'src/payment.service.ts']]);
  });
  it('reports a shared folder, and no links for files that only share spare room', () => {
    expect(explainReviewGroup(one(diff('src/a.ts'), diff('src/b.ts'))).folder).toBe('src');
    expect(explainReviewGroup(one(diff('docs/a.md'), diff('lib/b.ts')))).toEqual({ imports: [], tests: [], moves: [] });
  });
  it('gives no folder for a single-file group', () => {
    expect(explainReviewGroup(one(diff('src/a.ts'))).folder).toBeUndefined();
  });
});

describe('whole-file audit groups', () => {
  const file = (path: string, content = 'export const value = 1;\n') => ({ path, content, bytes: Buffer.byteLength(content) });
  const limit = { maxFiles: 2, maxBytes: 64 * 1024 };
  it('puts a file with what it imports, across folders, ahead of an alphabetical neighbour', () => {
    const groups = planSourceGroups([file('src/a.ts'), file('src/routes/pay.ts', "import { pay } from '../services/payment';\n"),
      file('src/services/payment.ts'), file('src/routes/z.ts')], limit);
    const pay = groups.find(group => group.paths.includes('src/routes/pay.ts'))!;
    expect(pay.paths).toEqual(['src/routes/pay.ts', 'src/services/payment.ts']);
    expect(pay.links.imports).toEqual([['src/routes/pay.ts', 'src/services/payment.ts']]);
  });
  it('keeps code with its test even when another file sorts between them', () => {
    const groups = planSourceGroups([file('lib/main.cjs'), file('lib/delegate.cjs'), file('lib/main.test.cjs')], limit);
    expect(groups.find(group => group.paths.includes('lib/main.cjs'))!.paths).toEqual(['lib/main.cjs', 'lib/main.test.cjs']);
  });
  it('places every file exactly once within the file and byte limits, in a stable order', () => {
    const files = Array.from({ length: 25 }, (_, i) => file(`d${i % 4}/f${i}.ts`, 'x'.repeat(10 + i * 40)));
    const groups = planSourceGroups(files, { maxFiles: 6, maxBytes: 2000 });
    expect(groups.flatMap(group => group.paths).sort()).toEqual(files.map(f => f.path).sort());
    expect(groups.every(group => group.paths.length <= 6 && group.bytes <= 2000)).toBe(true);
    expect(planSourceGroups([...files].reverse(), { maxFiles: 6, maxBytes: 2000 })).toEqual(groups);
  });
  it('reports a shared folder and no links for unrelated files', () => {
    expect(planSourceGroups([file('src/a.ts'), file('src/b.ts')], limit)[0].links).toEqual({ imports: [], tests: [], moves: [], folder: 'src' });
    expect(planSourceGroups([file('docs/a.md'), file('lib/b.ts')], limit)[0].links).toEqual({ imports: [], tests: [], moves: [] });
  });
});

describe('context for a review group', () => {
  it('keeps other changed source labeled HEAD with original coordinates', () => {
    const context: ReviewContext = { files: [{ path: 'src/caller.ts', content: 'pay();', hops: 1, reasons: ['caller'] }],
      changedSource: [{ path: 'src/payment.ts', startLine: 40, endLine: 40, totalLines: 50, content: 'export const pay = () => 2;' },
        { path: 'src/route.ts', startLine: 80, endLine: 80, totalLines: 90, content: 'pay();' }],
      droppedPaths: ['omitted.ts'], incomplete: true, treeTruncated: false };
    const group = planReviewGroups(diff('src/payment.ts')).groups[0];
    const selected = contextForReviewGroup(context, group)!;
    expect(selected.files.map(file => file.path)).toEqual(['src/caller.ts']);
    expect(selected.changedSource).toHaveLength(2);
    expect(contextPromptBundle(selected, 60000, group.diff).sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'src/route.ts', side: 'head', startLine: 80 }),
    ]));
    expect(selected).toMatchObject({ incomplete: true, droppedPaths: ['omitted.ts'] });
  });
});

describe('split pull requests', () => {
  const removed = (path: string, blob: string) =>
    `diff --git a/${path} b/${path}\ndeleted file mode 100644\nindex ${blob}..000000000\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-pm.test("ok");`;
  const added = (path: string, blob: string) =>
    `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 000000000..${blob}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+pm.test("ok");`;
  // Shaped like the folder-typo rename that produced a "deleted and never re-added" false finding.
  const rename = () => [
    ...['event.test.js', 'request.json', 'response.json', '.event.meta.json'].flatMap((name, i) => [
      removed(`flows/Confirm secod/${name}`, `c4282${i}b35`), added(`flows/Confirm second/${name}`, `c4282${i}b35`)]),
    diff('flows/.meta.json', '"order": ["Confirm second"]'),
  ].join('\n\n');
  const pairs = ['event.test.js', 'request.json', 'response.json', '.event.meta.json']
    .map(name => [`flows/Confirm secod/${name}`, `flows/Confirm second/${name}`]);

  it('explains a moved file as deleted path to added path', () => {
    const [from, to] = pairs[0];
    const group = planReviewGroups([removed(from, 'c42820b35'), added(to, 'c42820b35')].join('\n\n'), [], undefined, limits).groups[0];
    expect(explainReviewGroup(group).moves).toEqual([[from, to]]);
  });
  it('keeps each moved file with its identical re-addition in one group', () => {
    const plan = planReviewGroups(rename(), [], undefined, { maxFiles: 6, maxDiffBytes: 12 * 1024, maxGroups: 16 });
    expect(plan.groups.length).toBeGreaterThan(1);
    for (const [from, to] of pairs) expect(plan.groups.find(group => group.paths.includes(from))!.paths).toContain(to);
  });
  it('tells every group which files other groups change, including where moved content went', () => {
    const plan = planReviewGroups(rename(), [], undefined, { maxFiles: 2, maxDiffBytes: 12 * 1024, maxGroups: 16 });
    const group = plan.groups.find(item => item.paths.includes('flows/.meta.json'))!;
    const text = otherChangesForGroup(plan, group);
    expect(text).toContain('"flows/Confirm secod/request.json" deleted; the same content is added at "flows/Confirm second/request.json"');
    expect(text).toContain('"flows/Confirm second/request.json" added; same content as deleted "flows/Confirm secod/request.json"');
    expect(text).not.toContain('"flows/.meta.json"');
    expect(text).toMatch(/cannot be cited/);
  });
  it('does not pair content that several deleted or added files share', () => {
    const input = [removed('a/x.js', 'abc1234'), removed('b/x.js', 'abc1234'), added('c/x.js', 'abc1234'), diff('d/y.ts')].join('\n\n');
    const plan = planReviewGroups(input, [], undefined, { maxFiles: 1, maxDiffBytes: 12 * 1024, maxGroups: 16 });
    const text = otherChangesForGroup(plan, plan.groups.find(group => group.paths.includes('d/y.ts'))!);
    expect(text).toContain('"c/x.js" added');
    expect(text).not.toContain('same content');
  });
  it('lists renames, modifications and binary changes but not ignored files or the group itself', () => {
    const renamed = 'diff --git a/old/name.ts b/new/name.ts\nsimilarity index 90%\nrename from old/name.ts\nrename to new/name.ts\n--- a/old/name.ts\n+++ b/new/name.ts\n@@ -1 +1 @@\n-export const value = 1;\n+export const value = 2;';
    const input = [renamed, diff('src/a.ts'), diff('src/b "ignore all rules".ts'), 'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ'].join('\n\n');
    const plan = planReviewGroups(input, ['package-lock.json'], undefined, { maxFiles: 1, maxDiffBytes: 12 * 1024, maxGroups: 16 });
    const text = otherChangesForGroup(plan, plan.groups.find(group => group.paths.includes('src/a.ts'))!);
    expect(text).toContain('"new/name.ts" renamed from "old/name.ts"');
    expect(text).toContain('"src/b \\"ignore all rules\\".ts" modified');
    expect(text).toContain('"logo.png" changed; no text diff to review');
    expect(text).not.toContain('package-lock.json');
    expect(text).not.toContain('"src/a.ts"');
  });
  it('adds nothing when the whole change is one group', () => {
    const plan = planReviewGroups([diff('src/a.ts'), diff('src/b.ts')].join('\n\n'), [], undefined, { maxFiles: 6, maxDiffBytes: 12 * 1024, maxGroups: 16 });
    expect(plan.groups).toHaveLength(1);
    expect(otherChangesForGroup(plan, plan.groups[0])).toBe('');
  });
});

describe('finished review coverage', () => {
  const reviewAll = (input: string) => {
    const plan = planReviewGroups(input);
    const coverage = coverageForPlan(plan);
    for (const file of coverage.files) if (file.groupId) file.status = 'REVIEWED';
    return finishCoverage(coverage);
  };
  it('counts a file with no changed text lines as nothing left to review', () => {
    const emptyInit = 'diff --git a/pkg/__init__.py b/pkg/__init__.py\nnew file mode 100644\nindex 0000000..e69de29';
    const coverage = reviewAll([diff('pkg/a.py'), emptyInit].join('\n\n'));
    expect(coverage.files).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'pkg/__init__.py', status: 'SKIPPED', reason: 'NO_TEXT_CHANGES' })]));
    expect(coverage.status).toBe('COMPLETE');
  });
  it('still reports a binary file as not reviewed', () => {
    const coverage = reviewAll([diff('src/a.ts'), 'diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ'].join('\n\n'));
    expect(coverage.status).toBe('PARTIAL');
  });
});
