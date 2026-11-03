import { describe, expect, it } from 'vitest';
import { EVIDENCE_ID, reviewEvidenceReferences } from './review-evidence-references';
import { labelledReviewDiff } from './review-anchors';
import { validateReviewEvidence } from './review-evidence-validation';
import { normalizeAiError } from './ai-request-policy';

const diff = ['diff --git a/old.ts b/new.ts', '--- a/old.ts', '+++ b/new.ts',
  '@@ -10,3 +20,2 @@', ' start();', '-guard();', ' pay();',
  '@@ -40 +50 @@', '-old();', '+next();', '\\ No newline at end of file'].join('\n');
const refs = [...reviewEvidenceReferences(diff).values()];
const finding = (references: unknown[]) => ({ evidence: { trigger: 'A forged request enters payment.',
  before: 'The guard rejects it.', after: 'Payment executes.', fixPreserves: 'Valid requests remain supported.', references } });
function validate(references: unknown[], input = diff) {
  const value = finding(references);
  return validateReviewEvidence({ schemaVersion: 2, findings: [value] }, [value], input, undefined, 60000)[0]!;
}

describe('server evidence reference IDs', () => {
  it('labels removed guards and additions using original renamed paths and multiple-hunk coordinates', () => {
    expect(refs.map(({ path, side, lineNumber, text }) => ({ path, side, lineNumber, text }))).toEqual([
      { path: 'old.ts', side: 'before', lineNumber: 11, text: 'guard();' },
      { path: 'old.ts', side: 'before', lineNumber: 40, text: 'old();' },
      { path: 'new.ts', side: 'after', lineNumber: 50, text: 'next();' },
    ]);
    for (const ref of refs) expect(labelledReviewDiff(diff)).toContain(`evidence ${ref.id}`);
    expect(labelledReviewDiff(diff)).toContain(`[old 11 evidence ${refs[0].id}; no inline anchor] guard();`);
    expect(labelledReviewDiff(diff)).toContain('[new 21; context only] pay();');
    expect(reviewEvidenceReferences(diff)).toEqual(reviewEvidenceReferences(diff));
  });

  it('resolves a deletion-only citation without requiring copied coordinates or source', () => {
    const evidence = validate([{ id: refs[0].id }]);
    expect(evidence.references).toEqual([{ path: 'old.ts', side: 'before', lineNumber: 11, sourceLineHash: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(evidence).toEqual(validate([{ path: 'old.ts', side: 'before', lineNumber: 11, text: 'guard();' }]));
    expect(JSON.stringify(evidence)).not.toContain('guard();');
    expect(JSON.stringify(evidence)).not.toContain(refs[0].id);
    expect(validate([{ id: refs[2].id }]).references[0]).toMatchObject({ path: 'new.ts', side: 'after', lineNumber: 50 });
  });

  it('binds IDs to the full assigned diff, not just an unchanged source line', () => {
    const changed = diff.replace('next();', 'different();');
    expect([...reviewEvidenceReferences(changed).values()][0].id).not.toBe(refs[0].id);
    expect(() => validate([{ id: refs[0].id }], changed)).toThrowError(expect.objectContaining({ validationCode: 'reference-not-supplied' }));
    expect(() => validate([{ id: refs[2].id }], diff.replace('new.ts', 'other.ts'))).toThrow();
  });

  it('issues short IDs that stay distinct across a large single-file change', () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `+row(${i});`);
    const large = [...reviewEvidenceReferences(`diff --git a/a.ts b/a.ts\n@@ -0,0 +1,3000 @@\n${lines.join('\n')}`).keys()];
    expect(large).toHaveLength(3000);
    expect(large.every(id => EVIDENCE_ID.test(id))).toBe(true);
    expect(refs.every(ref => EVIDENCE_ID.test(ref.id))).toBe(true);
  });

  it.each([null, [], {}, { id: null }, { id: 'invented' }, { id: 'e1_' + '0'.repeat(12) },
    { id: 'e1_' + '0'.repeat(32) }, { id: refs[0].id + '0'.repeat(20) },
    { id: refs[0].id, path: 'old.ts' }, { id: refs[0].id, text: 'guard();' },
    { id: refs[0].id, side: 'after', lineNumber: 99 }, { id: ['e1_' + '0'.repeat(12)] },
  ])('rejects invalid or mixed references without guessing: %j', ref => {
    expect(() => validate([ref])).toThrowError(expect.objectContaining({ reason: 'ai-invalid-response' }));
  });

  it('does not authorize ID-looking text embedded in source or use context as a changed cause', () => {
    const fake = 'e1_' + '0'.repeat(12);
    const input = `diff --git a/a.ts b/a.ts\n@@ -1,2 +1,2 @@\n context();\n-old();\n+const label = "evidence ${fake}";`;
    expect(reviewEvidenceReferences(input).has(fake)).toBe(false);
    expect(() => validate([{ id: fake }], input)).toThrow();
    expect(() => validate([{ path: 'a.ts', side: 'after', lineNumber: 1, text: 'context();' }], input)).toThrowError(expect.objectContaining({ validationCode: 'reference-not-changed' }));
  });

  it('rejects ambiguous repeated locations and distinguishes identical code on different lines', () => {
    expect(reviewEvidenceReferences(diff + '\n' + diff).size).toBe(0);
    const input = 'diff --git a/a.ts b/a.ts\n@@ -0,0 +1,2 @@\n+same();\n+same();';
    expect(new Set(reviewEvidenceReferences(input).keys()).size).toBe(2);
    const overlapping = input + '\n@@ -0,0 +1 @@\n same();';
    expect([...reviewEvidenceReferences(overlapping).values()].map(r => r.lineNumber)).toEqual([2]);
  });

  it.each(['../outside.ts', '/absolute.ts', 'unknown', 'a\\b.ts'])('does not label unsafe paths: %s', path => {
    expect(reviewEvidenceReferences(`diff --git a/${path} b/${path}\n@@ -0,0 +1 @@\n+code();`).size).toBe(0);
  });

  it('handles file creation/deletion and excludes blank changes and unsupported quoted paths', () => {
    const created = 'diff --git a/a.ts b/a.ts\n--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1,2 @@\n+code();\n+  ';
    expect([...reviewEvidenceReferences(created).values()]).toMatchObject([{ path: 'a.ts', side: 'after', lineNumber: 1 }]);
    const deleted = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-guard();';
    expect([...reviewEvidenceReferences(deleted).values()]).toMatchObject([{ path: 'a.ts', side: 'before', lineNumber: 1 }]);
    expect(reviewEvidenceReferences('diff --git "a/a\\t.ts" "b/a\\t.ts"\n@@ -0,0 +1 @@\n+code();').size).toBe(0);
  });

  it('rejects the whole envelope if any finding has an invalid ID and keeps diagnostics source-free', () => {
    const values = [finding([{ id: refs[0].id }]), finding([{ id: 'PRIVATE_SOURCE_VALUE' }])];
    let rejected: unknown;
    try { validateReviewEvidence({ schemaVersion: 2, findings: values }, values, diff, undefined, 60000); }
    catch (error) { rejected = error; }
    const safe = normalizeAiError('AI', rejected);
    expect(safe).toMatchObject({ reason: 'ai-invalid-response', validationCode: 'reference-shape' });
    expect(JSON.stringify(safe)).not.toContain('PRIVATE_SOURCE_VALUE');
  });
});
