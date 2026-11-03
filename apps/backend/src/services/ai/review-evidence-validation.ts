import { createHash } from 'node:crypto';
import { DiffFilterService } from '../diff-filter.service';
import { contextPromptBundle, type ReviewContext } from './context-prompt';
import { AiRequestError, type ReviewValidationCode } from './ai-request-policy';
import type { FindingEvidence } from './finding-taxonomy';
import { EVIDENCE_ID, reviewEvidenceReferences } from './review-evidence-references';

const invalid = (code: ReviewValidationCode): never => { throw new AiRequestError('ai-invalid-response', 'AI', undefined, code); };
const key = (path: string, side: string, line: number) => JSON.stringify([path, side, line]);
// Diff "after" and numbered "head" excerpts describe the same post-change file.
// Index before/context separately; resolve() may alias context to head when the exact text matches.
const sourceKey = (path: string, side: string, line: number) => key(path, side === 'head' ? 'after' : side, line);
const hash = (line: string) => createHash('sha256').update(line).digest('hex');
const safePath = (path: string) => Boolean(path) && path.length <= 1024 && !path.startsWith('/') &&
  !/[\\\x00-\x1f]/.test(path) && !path.split('/').some(part => part === '..' || part === '.');

/** Only exact source actually supplied to the model can support a decision. */
export function reviewSourceIndex(diff: string, context: ReviewContext | undefined, maxContextChars: number,
  extraSources: import('./context-prompt').SuppliedSource[] = []) {
  const catalog = reviewEvidenceReferences(diff);
  const lines = new Map<string, string>();
  const suppliedSides = new Map<string, Set<FindingEvidence['references'][number]['side']>>();
  const changed = new Set<string>();
  const ambiguous = new Set<string>();
  const add = (path: string, side: FindingEvidence['references'][number]['side'], number: number, text: string, isChanged = false) => {
    if (!safePath(path) || !Number.isSafeInteger(number) || number < 1) return;
    const id = sourceKey(path, side, number), normalized = text.trim();
    if (lines.has(id) && lines.get(id) !== normalized) ambiguous.add(id);
    lines.set(id, normalized);
    if (!suppliedSides.has(id)) suppliedSides.set(id, new Set());
    suppliedSides.get(id)!.add(side);
    if (isChanged) changed.add(id);
  };
  for (const chunk of DiffFilterService.splitDiffByFile(diff)) {
    let before = 0, after = 0, inHunk = false;
    const path = chunk.filename.replace(/^\.\//, '');
    const oldPath = /^--- a\/(.+)$/m.exec(chunk.content)?.[1].replace(/\r$/, '') ?? path;
    for (const line of chunk.content.split('\n')) {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) { before = Number(hunk[1]); after = Number(hunk[2]); inHunk = true; continue; }
      if (!inHunk || line.startsWith('\\')) continue;
      if (line.startsWith('-')) add(oldPath, 'before', before++, line.slice(1), true);
      else if (line.startsWith('+')) add(path, 'after', after++, line.slice(1), true);
      else if (line.startsWith(' ')) { add(oldPath, 'before', before++, line.slice(1)); add(path, 'after', after++, line.slice(1)); }
    }
  }
  for (const source of [...contextPromptBundle(context, maxContextChars, diff).sources, ...extraSources]) {
    if (!source.content) continue;
    source.content.split(/\r?\n/).forEach((line, i) => add(source.path, source.side, source.startLine + i, line));
  }
  const resolve = (ref: unknown): FindingEvidence['references'][number] => {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return invalid('reference-shape');
    const r = ref as Record<string, unknown>;
    if (Object.hasOwn(r, 'id')) {
      if (Object.keys(r).length !== 1 || typeof r.id !== 'string' || !EVIDENCE_ID.test(r.id)) return invalid('reference-shape');
      const resolved = catalog.get(r.id);
      if (!resolved) return invalid('reference-not-supplied');
      if (ambiguous.has(sourceKey(resolved.path, resolved.side, resolved.lineNumber))) return invalid('reference-not-supplied');
      return { path: resolved.path, side: resolved.side, lineNumber: resolved.lineNumber, sourceLineHash: hash(resolved.text.trim()) };
    }
    if (typeof r.path !== 'string' || !safePath(r.path) || !Number.isSafeInteger(r.lineNumber) ||
        !['before', 'after', 'head', 'context'].includes(String(r.side)) ||
        typeof r.text !== 'string' || !r.text.trim() || r.text.length > 1024) return invalid('reference-shape');
    const requested = sourceKey(r.path, String(r.side), r.lineNumber as number), text = r.text.trim();
    if (ambiguous.has(requested)) return invalid('reference-not-supplied');
    // Context files are read at head, so head/after/context labels on an exact line are one file; before stays separate.
    const keys = r.side === 'before' ? [requested] : [requested, ...['after', 'context'].map(s => sourceKey(r.path as string, s, r.lineNumber as number))];
    const id = keys.find(k => !ambiguous.has(k) && lines.get(k) === text);
    if (!id) return invalid('reference-not-supplied');
    const requestedSide = r.side as FindingEvidence['references'][number]['side'];
    const actualSides = suppliedSides.get(id)!;
    const side = actualSides.has(requestedSide) ? requestedSide : actualSides.has('after') ? 'after' : actualSides.has('head') ? 'head' : 'context';
    return { path: r.path, side,
      lineNumber: r.lineNumber as number, sourceLineHash: hash(r.text.trim()) };
  };
  return { resolve, isChanged: (ref: FindingEvidence['references'][number]) => changed.has(sourceKey(ref.path, ref.side, ref.lineNumber)) };
}

/** Legacy responses remain compatible; declared v2 must carry valid evidence.
 * This validates supplied coordinates/shape, not whether a model's claim is true. */
export function validateReviewEvidence(raw: unknown, findings: unknown[], diff: string, context: ReviewContext | undefined,
  maxContextChars: number): Array<FindingEvidence | undefined> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.hasOwn(raw, 'schemaVersion')) return findings.map(() => undefined);
  if ((raw as Record<string, unknown>).schemaVersion !== 2 || !Object.hasOwn(raw, 'findings')) invalid('schema');
  const source = reviewSourceIndex(diff, context, maxContextChars);
  const text = (record: Record<string, unknown>, name: string) => {
    const value = record[name];
    if (typeof value !== 'string' || !value.trim() || value.length > 400) return invalid('evidence-text');
    return value.trim();
  };
  return findings.map(value => {
    const item = value as Record<string, unknown> | null;
    const evidence = item?.evidence as Record<string, unknown> | undefined;
    if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return invalid('evidence-shape');
    if (!Array.isArray(evidence.references) || evidence.references.length < 1 || evidence.references.length > 3) return invalid('reference-shape');
    const references = evidence.references.map(source.resolve);
    if (!references.some(source.isChanged)) return invalid('reference-not-changed');
    return { version: 2, trigger: text(evidence, 'trigger'), before: text(evidence, 'before'),
      after: text(evidence, 'after'), fixPreserves: text(evidence, 'fixPreserves'), references };
  });
}
