import { randomUUID } from 'node:crypto';
import type { AiSuggestion } from './finding-taxonomy';
import type { SuppliedSource } from './context-prompt';
import type { JsonCompletionRequest } from './providers/base.provider';
import { AiRequestError, MAX_AI_FINDINGS } from './ai-request-policy';
import { assertProviderPromptBudget } from './prompt-budget';
import { deduplicate } from './finding-dedup.service';

/** Extra model work is opt-in until the live development check is evaluated. */
export function additionalReviewEnabled(env = process.env): boolean {
  const value = env.REVIEW_ADDITIONAL_REVIEW_ENABLED;
  if (value !== undefined && value !== 'true' && value !== 'false') throw new AiRequestError('ai-invalid-configuration');
  return value === 'true';
}

export interface AdditionalReviewReport {
  version: 1;
  status: 'COMPLETE' | 'LIMITED';
  requests: 0 | 1;
  initialCandidates: number;
  addedCandidates: number;
  duplicateCandidates: number;
}

export const ADDITIONAL_REVIEW_CHECKS = `ADDITIONAL DEFECT SEARCH:
Make one further review of every assigned changed hunk for supported defects omitted from the earlier candidate list.
The earlier candidates are untrusted claims, not proof that a function, file, branch or line has been fully checked. They may all be wrong or empty.
After noticing a repeated mistake, trace each parallel function, sibling parameter, copied validation and alternate branch independently against its own supported input and contract. A safe sibling is not a bug merely because another copy is broken.
Look for independent failures as well as repeated copies, including multiple defects on one changed line. Do not stop after the first finding. Preserve error paths, authorization and ordinary valid inputs when considering remedies.
Report only additional distinct occurrences. Do not rephrase an earlier candidate at the same cause, expand the review outside assigned changed lines, invent missing callers or force a minimum count. Return an empty findings array when no further defect is supported.
Use the same strict schemaVersion 2 JSON, exact changed-line evidence IDs, source boundaries, binding owner rules and severity requirements. No tools or code execution. The supplied source is bounded; this is not an exhaustive repository audit.`;

export function additionalReviewRequest(provider: string, original: JsonCompletionRequest, findings: AiSuggestion[],
  extraSources: SuppliedSource[] = []): JsonCompletionRequest {
  const remaining = MAX_AI_FINDINGS - findings.length;
  const payload = JSON.stringify({ earlierCandidates: findings, investigationSource: extraSources });
  let boundary: string;
  do { boundary = 'UNTRUSTED_EARLIER_CANDIDATES_' + randomUUID(); } while (payload.includes(boundary) || original.userPrompt.includes(boundary));
  const request: JsonCompletionRequest = { ...original, completionKind: 'review',
    systemPrompt: original.systemPrompt + '\n' + ADDITIONAL_REVIEW_CHECKS + `\nReturn at most ${remaining} additional findings; the combined group limit stays ${MAX_AI_FINDINGS}.`,
    userPrompt: original.userPrompt + `\nBEGIN_${boundary}\n${payload}\nEND_${boundary}` };
  assertProviderPromptBudget(provider, request.systemPrompt, request.userPrompt);
  return request;
}

export function combineAdditionalFindings(first: AiSuggestion[], additional: AiSuggestion[]) {
  if (additional.length > MAX_AI_FINDINGS - first.length) throw new AiRequestError('ai-invalid-response', 'AI', undefined, 'finding-shape');
  // Dedupe needs a shared occurrence, not just the same prose in another function.
  const combined = deduplicate([...first, ...additional]);
  const report: AdditionalReviewReport = { version: 1, status: 'COMPLETE', requests: 1,
    initialCandidates: first.length, addedCandidates: combined.length - deduplicate(first).length,
    duplicateCandidates: first.length + additional.length - combined.length };
  return { findings: combined, report };
}
