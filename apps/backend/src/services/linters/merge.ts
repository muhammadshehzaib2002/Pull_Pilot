import type { AiSuggestion } from '../ai/finding-taxonomy';
import { DiffFilterService } from '../diff-filter.service';
import type { SeverityLevel } from '../config.service';

/**
 * How linter findings join a review.
 *
 * - Security-category results bypass `min_severity`, like every other
 *   deterministic security finding; quality results honour it (style-only
 *   results are INFO and appear only with `min_severity: info`).
 * - A linter result on the same file and line as an AI, rule or probe
 *   finding of the same family (security vs quality) is folded into that
 *   finding as corroboration (`sources` gains LINTER, `ruleKeys` gains the
 *   tool rule) instead of becoming a second comment.
 */

export function applyLinterSeverityPolicy<T extends AiSuggestion>(findings: T[], minSeverity: SeverityLevel): T[] {
  return findings.filter(finding => finding.agentType === 'SECURITY' || DiffFilterService.isSeverityMet(finding.priority, minSeverity));
}

const family = (finding: AiSuggestion) => finding.agentType === 'SECURITY' ? 'SECURITY' : 'QUALITY';
const place = (finding: AiSuggestion) => JSON.stringify([finding.filePath.replace(/\\/g, '/').replace(/^\.\//, ''), finding.lineNumber, family(finding)]);

export function foldLinterFindings(base: AiSuggestion[], linters: AiSuggestion[]): AiSuggestion[] {
  const out = base.map(finding => ({ ...finding }));
  const index = new Map<string, AiSuggestion>();
  for (const finding of out) if (finding.lineNumber > 0 && !index.has(place(finding))) index.set(place(finding), finding);
  const remaining: AiSuggestion[] = [];
  for (const linter of linters) {
    const target = linter.lineNumber > 0 ? index.get(place(linter)) : undefined;
    if (!target) { remaining.push(linter); continue; }
    const ruleKey = (linter as AiSuggestion & { ruleKey?: string }).ruleKey;
    target.sources = [...new Set([...(target.sources ?? [target.source ?? 'LLM']), 'LINTER' as const])];
    target.ruleKeys = [...new Set([...(target.ruleKeys ?? []), ...(linter.ruleKeys ?? []), ...(ruleKey ? [ruleKey] : [])])].slice(0, 20);
  }
  return [...out, ...remaining];
}
