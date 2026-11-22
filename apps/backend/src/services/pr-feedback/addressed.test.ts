import { describe, expect, it } from 'vitest';
import { evaluateAddressed, parseOldSideChanges, type CompareResult } from './addressed';

const ahead = (files: CompareResult['files'], extra: Partial<CompareResult> = {}): CompareResult => ({ status: 'ahead', files, ...extra });
const finding = { path: 'src/auth.ts', line: 40 };

describe('patch parsing', () => {
  it('tracks old-side removals and insertion points across hunks', () => {
    const parsed = parseOldSideChanges([
      '@@ -10,3 +10,4 @@ fn',
      ' a', '-b', '+B', '+B2', ' c',
      '@@ -50,0 +52,2 @@',
      '+x', '+y',
    ].join('\n'))!;
    expect([...parsed.removed]).toEqual([11]);
    expect([...parsed.insertedAfter].sort((a, b) => a - b)).toEqual([11, 50]);
  });
  it('rejects text that is not a unified diff', () => {
    expect(parseOldSideChanges('Binary files differ')).toBeNull();
    expect(parseOldSideChanges('@@ -1 +1 @@\n?? weird')).toBeNull();
  });
  it('ignores "no newline" markers', () => {
    expect(parseOldSideChanges('@@ -1,1 +1,1 @@\n-a\n\\ No newline at end of file\n+b')!.removed.has(1)).toBe(true);
  });
});

describe('addressed-rate mapping', () => {
  it('marks a finding addressed when its line was edited', () => {
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'modified', patch: '@@ -39,3 +39,3 @@\n a\n-b\n+B\n c' }]), finding)).toBe('ADDRESSED');
  });
  it('counts a guard inserted just above the flagged line', () => {
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'modified', patch: '@@ -37,2 +37,4 @@\n a\n+if (!ok) return;\n+// guard\n b' }]), finding)).toBe('ADDRESSED');
  });
  it('is not fooled by line shifts from edits elsewhere in the file', () => {
    // Ten lines added at the top move line 40 to 50, but line 40 itself is untouched.
    const patch = '@@ -1,2 +1,12 @@\n a\n' + '+new\n'.repeat(10) + ' b';
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'modified', patch }]), finding)).toBe('NOT_ADDRESSED');
    // Edits far below the finding do not count either.
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'modified', patch: '@@ -90,2 +90,2 @@\n-x\n+y\n z' }]), finding)).toBe('NOT_ADDRESSED');
  });
  it('treats an unchanged file as not addressed only when the file list is complete', () => {
    expect(evaluateAddressed(ahead([{ filename: 'other.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }]), finding)).toBe('NOT_ADDRESSED');
    expect(evaluateAddressed(ahead([], { truncated: true }), finding)).toBe('UNKNOWN');
    const many = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}.ts`, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }));
    expect(evaluateAddressed(ahead(many), finding)).toBe('UNKNOWN');
  });
  it('marks a deleted file outdated', () => {
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'removed' }]), finding)).toBe('OUTDATED');
  });
  it('follows a rename and reads its patch in old coordinates', () => {
    expect(evaluateAddressed(ahead([{ filename: 'src/login.ts', previous_filename: 'src/auth.ts', status: 'renamed', changes: 0 }]), finding)).toBe('NOT_ADDRESSED');
    expect(evaluateAddressed(ahead([{ filename: 'src/login.ts', previous_filename: 'src/auth.ts', status: 'renamed', changes: 2,
      patch: '@@ -40,1 +40,1 @@\n-a\n+b' }]), finding)).toBe('ADDRESSED');
  });
  it('is unknown when a rename and a new file at the old path are both present', () => {
    expect(evaluateAddressed(ahead([
      { filename: 'src/login.ts', previous_filename: 'src/auth.ts', status: 'renamed', changes: 0 },
      { filename: 'src/auth.ts', status: 'added', patch: '@@ -0,0 +1 @@\n+x' },
    ]), finding)).toBe('UNKNOWN');
  });
  it('is unknown without a readable patch', () => {
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'modified' }]), finding)).toBe('UNKNOWN');
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'modified', patch: 'garbage' }]), finding)).toBe('UNKNOWN');
    expect(evaluateAddressed(ahead([{ filename: 'src/auth.ts', status: 'copied', patch: '@@ -40 +40 @@\n-a\n+b' }]), finding)).toBe('UNKNOWN');
  });
  it('does not trust a compare after a force-push, except for GitHub outdated threads', () => {
    const diverged: CompareResult = { status: 'diverged', files: [{ filename: 'src/auth.ts', status: 'modified', patch: '@@ -40 +40 @@\n-a\n+b' }] };
    expect(evaluateAddressed(diverged, finding)).toBe('UNKNOWN');
    expect(evaluateAddressed(diverged, finding, true)).toBe('OUTDATED');
    expect(evaluateAddressed(null, finding)).toBe('UNKNOWN');
    expect(evaluateAddressed({ status: 'identical', files: [] }, finding)).toBe('NOT_ADDRESSED');
  });
  it('is unknown without a usable location', () => {
    expect(evaluateAddressed(ahead([]), { path: null, line: 3 })).toBe('UNKNOWN');
    expect(evaluateAddressed(ahead([]), { path: 'a.ts', line: 0 })).toBe('UNKNOWN');
  });
});
