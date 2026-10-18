import { describe, expect, it } from 'vitest';
import { validateReviewEvidence } from './review-evidence-validation';
import { contextPromptBundle, type ReviewContext } from './context-prompt';
import { normalizeSuggestions, normalizeStoredSuggestions } from './finding-taxonomy';
import { deduplicate } from './finding-dedup.service';
import { normalizeAiError } from './ai-request-policy';

const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-guard();\n+unsafe();\n same();';
const citation = { path: 'a.ts', side: 'after', lineNumber: 1, text: 'unsafe();' };
const finding = () => ({ evidence: { trigger: 'The shown request enters the operation.', before: 'The guard rejects it.',
  after: 'The operation executes.', fixPreserves: 'Keep authorized operations working.', references: [{ ...citation }] } });
function check(value = finding(), context?: ReviewContext) {
  return validateReviewEvidence({ schemaVersion: 2, findings: [value] }, [value], diff, context, 60000);
}

describe('versioned review evidence', () => {
  it('exposes only a fixed diagnostic code and retains it through provider normalization', () => {
    const value = finding(); value.evidence.references[0].text = 'PRIVATE_SOURCE_VALUE';
    let rejected: unknown;
    try { check(value); } catch (error) { rejected = error; }
    const safe = normalizeAiError('Grok', rejected);
    expect(safe).toMatchObject({ reason: 'ai-invalid-response', validationCode: 'reference-not-supplied', retryable: false });
    expect(safe.message + JSON.stringify(safe)).not.toContain('PRIVATE_SOURCE_VALUE');
    value.evidence.references = [{ path: 'a.ts', side: 'after', lineNumber: 2, text: 'same();' }];
    expect(() => check(value)).toThrowError(expect.objectContaining({ validationCode: 'reference-not-changed' }));
    value.evidence.references = [{ ...citation }]; value.evidence.trigger = 'x'.repeat(401);
    expect(() => check(value)).toThrowError(expect.objectContaining({ validationCode: 'evidence-text' }));
  });
  it('matches source coordinates and keeps hashes rather than copied source bodies', () => {
    const result = check()[0]!;
    expect(result.version).toBe(2);
    expect(result.references[0]).toMatchObject({ path: 'a.ts', side: 'after', lineNumber: 1 });
    expect(result.references[0].sourceLineHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.references[0]).not.toHaveProperty('text');
  });
  it('supports removed guards without requiring an inline added-line anchor', () => {
    const value = finding(); value.evidence.references = [{ path: 'a.ts', side: 'before', lineNumber: 1, text: 'guard();' }];
    expect(check(value)[0]?.references[0].side).toBe('before');
  });
  it('preserves checked evidence through storage and dedupe, but never trusts model-supplied server metadata', () => {
    const evidence = check()[0]!;
    const value = { filePath: 'a.ts', lineNumber: 1, agentType: 'BUG', priority: 'HIGH', issue: 'A real regression', suggestion: 'Restore guard', evidence };
    expect(normalizeSuggestions([value])[0]).not.toHaveProperty('evidence');
    const stored = normalizeStoredSuggestions([value])[0];
    expect(stored.evidence).toEqual(evidence);
    expect(deduplicate([stored, stored])[0].evidence).toEqual(evidence);
    const forged = { ...value, evidence: { ...evidence, references: [{ ...evidence.references[0], sourceLineHash: 'forged' }] } };
    expect(normalizeStoredSuggestions([forged])[0]).not.toHaveProperty('evidence');
  });
  it.each([
    { path: '../secret', side: 'after', lineNumber: 1, text: 'unsafe();' },
    { ...citation, path: 'not-supplied.ts' }, { ...citation, lineNumber: 9 },
    { ...citation, text: 'madeUp();' }, { ...citation, side: 'verified' },
    { ...citation, lineNumber: 2, text: 'same();' },
  ])('rejects forged or unchanged-only evidence: %j', reference => {
    const value = finding(); value.evidence.references = [reference];
    expect(() => check(value)).toThrowError(expect.objectContaining({ reason: 'ai-invalid-response' }));
  });
  it('accepts only related source lines actually included by the renderer', () => {
    const context: ReviewContext = { files: [{ path: 'caller.ts', content: 'shown();\n' + 'x'.repeat(90000) + '\nsecret();', reasons: ['caller'], hops: 1 }],
      droppedPaths: [], treeTruncated: false, incomplete: false };
    const value = finding();
    value.evidence.references.push({ path: 'caller.ts', side: 'context', lineNumber: 1, text: 'shown();' });
    expect(check(value, context)[0]?.references).toHaveLength(2);
    value.evidence.references[1] = { path: 'caller.ts', side: 'context', lineNumber: 3, text: 'secret();' };
    expect(() => check(value, context)).toThrow();
    expect(contextPromptBundle(context, 60000).text).not.toContain('secret();');
  });
  it('validates changed-head excerpt coordinates and excludes omitted excerpts', () => {
    const context: ReviewContext = { files: [], droppedPaths: [], treeTruncated: false, incomplete: false,
      changedSource: [{ path: 'a.ts', startLine: 70, endLine: 70, totalLines: 100, content: 'let index = 0;' }] };
    const value = finding(); value.evidence.references.push({ path: 'a.ts', side: 'head', lineNumber: 70, text: 'let index = 0;' });
    expect(check(value, context)[0]?.references).toHaveLength(2);
    context.changedSource[0].content = 'x'.repeat(25000) + '\nlet index = 0;';
    expect(() => check(value, context)).toThrow();
  });
  it('rejects incomplete evidence and unknown schema versions; legacy findings remain unmarked', () => {
    for (const field of ['trigger', 'before', 'after', 'fixPreserves']) {
      const value = finding(); (value.evidence as Record<string, unknown>)[field] = '';
      expect(() => check(value)).toThrow();
    }
    const value = finding(); value.evidence.references = [];
    expect(() => check(value)).toThrow();
    expect(() => validateReviewEvidence({ schemaVersion: 3, findings: [] }, [], diff, undefined, 60000)).toThrow();
    expect(validateReviewEvidence({ findings: [{}] }, [{}], diff, undefined, 60000)).toEqual([undefined]);
    expect(validateReviewEvidence({ schemaVersion: 2, findings: [] }, [], diff, undefined, 60000)).toEqual([]);
  });
});
