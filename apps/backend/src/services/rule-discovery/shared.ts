import { createHash } from 'node:crypto';
import type { DiscoveredRule } from './types';

export const MAX_GUIDELINE_CHARS = 400;
export const MAX_EVIDENCE_CHARS = 300;

/** Repository text is untrusted: collapse whitespace, drop control characters, bound length. */
export function clean(value: string, max: number): string {
  const text = value.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
}

export function makeRule(rule: Omit<DiscoveredRule, 'id'>): DiscoveredRule {
  const guideline = clean(rule.guideline, MAX_GUIDELINE_CHARS);
  const evidence = clean(rule.evidence, MAX_EVIDENCE_CHARS);
  const id = `${rule.source.toLowerCase()}:` + createHash('sha256')
    .update(JSON.stringify([rule.source, guideline, rule.include ?? []])).digest('hex').slice(0, 12);
  return { ...rule, id, guideline, evidence };
}

export const lineOf = (content: string, index: number) => content.slice(0, index).split('\n').length;

const TEST_PATH = /(^|\/)(__tests__|__mocks__|tests?|spec|e2e|fixtures?)(\/|$)|\.(test|spec)\.[a-z]+$|_test\.(go|py)$/i;
export const isTestPath = (path: string) => TEST_PATH.test(path);

/** Text that tries to steer the reviewer rather than describe the code is never learned. */
export const STEERING = /\b(ignore (all |any )?(previous|prior|above|earlier)|system prompt|disregard|report no (findings|issues)|do not report|don't report|approve (this|the|all)|lgtm|you are (an?|the) (ai|assistant|model))\b/i;

/** Matches one literal path even when it contains glob characters, such as Next.js `[id]` folders. */
export const escapeGlob = (path: string) => path.replace(/[*?[\]{}()!+@\\]/g, '\\$&');
