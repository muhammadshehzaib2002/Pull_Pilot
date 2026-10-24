import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextForReviewGroup, planReviewGroups, reviewGroupLimits } from './review-groups';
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
