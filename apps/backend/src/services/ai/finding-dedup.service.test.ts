import { describe, it, expect } from 'vitest';
import { deduplicate, fingerprint } from './finding-dedup.service';
import { AiSuggestion } from './finding-taxonomy';

function finding(overrides: Partial<AiSuggestion> = {}): AiSuggestion {
  return {
    filePath: 'src/payment.service.ts',
    lineNumber: 42,
    agentType: 'BUG',
    issue: 'Unchecked user.id may be null',
    suggestion: 'Guard with if (!user.id) throw',
    priority: 'MEDIUM',
    ...overrides,
  };
}

const sharedCause: NonNullable<AiSuggestion['evidence']> = { version: 2, trigger: 'A supplied input.', before: 'Rejected.', after: 'Accepted.',
  fixPreserves: 'Valid inputs.', references: [{ path: 'src/payment.service.ts', side: 'before', lineNumber: 42, sourceLineHash: 'a'.repeat(64) }] };

describe('fingerprint', () => {
  it('folds code identifiers to a placeholder', () => {
    const a = fingerprint('user.id is not validated');
    const b = fingerprint('payment.amount is not validated');
    expect(a).toBe(b);
  });

  it('drops punctuation and stopwords', () => {
    expect(fingerprint('The value, is; null!')).toBe(fingerprint('value null'));
  });

  it('keeps words that carry meaning apart', () => {
    expect(fingerprint('missing transaction')).not.toBe(fingerprint('missing validation'));
  });
});

describe('deduplicate', () => {
  it('keeps repeated defects in sibling functions without inline anchors', () => {
    const reports = [finding({ lineNumber: 12, issue: 'Valid one-dimensional sizes are rejected.' }),
      finding({ lineNumber: 72, issue: 'Valid one-dimensional sizes are rejected.' })];
    expect(deduplicate(reports)).toEqual(reports);
  });
  it('keeps separate removed guards even with the same summary location and wording', () => {
    const evidence = (line: number): NonNullable<AiSuggestion['evidence']> => ({ version: 2, trigger: 'Forged events.', before: 'Rejected.', after: 'Accepted.',
      fixPreserves: 'Valid events.', references: [{ path: 'src/payment.service.ts', side: 'before', lineNumber: line, sourceLineHash: String(line).padStart(64, '0') }] });
    const reports = [finding({ lineNumber: 0, evidence: evidence(12) }), finding({ lineNumber: 0, evidence: evidence(72) })];
    expect(deduplicate(reports)).toEqual(reports);
  });
  it('does not fold two different case-sensitive Git paths into the same file', () => {
    const reports = [finding({ filePath: 'src/Payment.ts' }), finding({ filePath: 'src/payment.ts' })];
    expect(deduplicate(reports)).toEqual(reports);
  });
  it('keeps independent named parameters on the same changed line', () => {
    const reports = [finding({ issue: '`width` now accepts invalid negative dimensions.' }),
      finding({ issue: '`height` now accepts invalid negative dimensions.' })];
    expect(deduplicate(reports)).toEqual(reports);
  });
  it('keeps adjacent similar claims without a shared source cause', () => {
    const reports = [finding({ lineNumber: 42 }), finding({ lineNumber: 43 })];
    expect(deduplicate(reports)).toEqual(reports);
  });
  it('does not let one inline anchor override conflicting changed-source evidence', () => {
    const first = finding({ verifiedAnchor: 'a1_' + 'b'.repeat(32), evidence: sharedCause });
    const second = finding({ evidence: { ...sharedCause, references: [{ ...sharedCause.references[0]!, lineNumber: 72 }] } });
    expect(deduplicate([first, second])).toEqual([first, second]);
  });
  it('preserves different dotted fields mentioned on the same changed line', () => {
    const reports = [finding({ issue: 'user.id is not validated.' }), finding({ issue: 'order.id is not validated.' })];
    expect(deduplicate(reports)).toEqual(reports);
  });
  it('returns an empty array untouched', () => {
    expect(deduplicate([])).toEqual([]);
  });

  it('returns a single finding untouched', () => {
    const only = finding();
    expect(deduplicate([only])).toEqual([only]);
  });

  it('collapses byte-identical repeats', () => {
    const input = [finding(), finding()];
    expect(deduplicate(input)).toHaveLength(1);
  });

  it('does not mutate the input array', () => {
    const input = [finding(), finding()];
    deduplicate(input);
    expect(input).toHaveLength(2);
  });

  it('merges adjacent reports when source evidence identifies the same changed cause', () => {
    const input = [
      finding({ lineNumber: 42, evidence: sharedCause }),
      finding({ lineNumber: 44, issue: 'Unchecked user.id may be null here', evidence: sharedCause }),
    ];
    expect(deduplicate(input)).toHaveLength(1);
  });

  it('keeps the lowest cited line so the reader jumps to the right place', () => {
    const input = [finding({ lineNumber: 44, evidence: sharedCause }), finding({ lineNumber: 42, evidence: sharedCause })];
    expect(deduplicate(input)[0].lineNumber).toBe(42);
  });

  it('keeps the strongest severity when merging', () => {
    const input = [
      finding({ priority: 'MEDIUM', issue: 'SQL injection via string concatenation' }),
      finding({
        priority: 'CRITICAL',
        issue: 'SQL injection caused by string concatenation',
        suggestion: 'Use a parameterised query instead',
      }),
    ];
    expect(deduplicate(input)[0].priority).toBe('CRITICAL');
  });

  it('keeps the longer suggestion text', () => {
    const input = [
      finding({ suggestion: 'short' }),
      finding({ suggestion: 'a considerably longer and more useful explanation' }),
    ];
    expect(deduplicate(input)[0].suggestion).toContain('considerably longer');
  });

  it('preserves distinct issues in the same file and category', () => {
    const input = [
      finding({ lineNumber: 10, issue: 'missing transaction' }),
      finding({ lineNumber: 80, issue: 'unhandled promise rejection' }),
    ];
    expect(deduplicate(input)).toHaveLength(2);
  });

  it('preserves distinct categories on the same line', () => {
    const input = [
      finding({ lineNumber: 10, agentType: 'BUG', issue: 'same words here' }),
      finding({ lineNumber: 10, agentType: 'SECURITY', issue: 'same words here' }),
    ];
    expect(deduplicate(input)).toHaveLength(2);
  });

  it('preserves the same issue across different files', () => {
    const input = [
      finding({ filePath: 'src/a.ts' }),
      finding({ filePath: 'src/b.ts' }),
    ];
    expect(deduplicate(input)).toHaveLength(2);
  });

  it('treats a reworded report of one problem as a duplicate', () => {
    const input = [
      finding({ issue: 'SQL injection via string concatenation', evidence: sharedCause }),
      finding({ lineNumber: 43, issue: 'SQL injection caused by string concatenation', evidence: sharedCause }),
    ];
    expect(deduplicate(input)).toHaveLength(1);
  });

  it('keeps two problems on the same line that only share a word', () => {
    const input = [
      finding({ issue: 'unhandled promise rejection' }),
      finding({ issue: 'missing transaction rollback' }),
    ];
    expect(deduplicate(input)).toHaveLength(2);
  });

  it('preserves input order of the survivors', () => {
    const input = [
      finding({ lineNumber: 5, issue: 'first problem entirely' }),
      finding({ lineNumber: 900, issue: 'second problem entirely' }),
      finding({ lineNumber: 5, issue: 'first problem entirely' }),
    ];
    const out = deduplicate(input);
    expect(out).toHaveLength(2);
    expect(out[0].lineNumber).toBe(5);
    expect(out[1].lineNumber).toBe(900);
  });
});
