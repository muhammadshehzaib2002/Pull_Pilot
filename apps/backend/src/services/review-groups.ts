import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { DiffFilterService } from './diff-filter.service';
import { inspectFileImports, resolveContextImport } from './language-imports';
import type { ReviewContext } from './ai/context-prompt';
import { AiRequestError, assertReviewSize } from './ai/ai-request-policy';
import type { InvestigationReport } from './ai/investigation-types';

export type ReviewFileStatus = 'PENDING' | 'REVIEWED' | 'FAILED' | 'SKIPPED';
export interface ReviewFileCoverage {
  path: string;
  status: ReviewFileStatus;
  groupId?: string;
  reason?: string;
}
export interface ReviewCoverage {
  version: 1;
  status: 'IN_PROGRESS' | 'COMPLETE' | 'PARTIAL';
  totalGroups: number;
  completedGroups: number;
  files: ReviewFileCoverage[];
  investigations?: Array<InvestigationReport & { groupId: string }>;
}
export interface ReviewGroup { id: string; paths: string[]; diff: string }
export interface ReviewGroupPlan {
  version: 1;
  groups: ReviewGroup[];
  files: ReviewFileCoverage[];
}
export interface ReviewGroupLimits { maxFiles: number; maxDiffBytes: number; maxGroups: number }
const setting = (value: string | undefined, fallback: number, max: number) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
};
export function reviewGroupLimits(): ReviewGroupLimits {
  return {
    maxFiles: setting(process.env.REVIEW_GROUP_MAX_FILES, 6, 20),
    maxDiffBytes: setting(process.env.REVIEW_GROUP_MAX_DIFF_BYTES, 12 * 1024, 64 * 1024),
    maxGroups: setting(process.env.REVIEW_MAX_GROUPS, 16, 32),
  };
}
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const stem = (path: string) => posix.basename(path).replace(/\.[^.]+$/, '').replace(/\.(?:test|spec)$/, '');
const scope = (path: string) => posix.dirname(path).replace(/\/(?:__tests__|tests?)$/, '');
const hasHunks = (diff: string) => /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(diff);

/** Heuristics choose neighbors; file membership and complete diffs are hard constraints. */
export function planReviewGroups(diff: string, ignoredFiles: string[] = [], context?: ReviewContext,
  limits = reviewGroupLimits()): ReviewGroupPlan {
  assertReviewSize(diff);
  if (![limits.maxFiles, limits.maxDiffBytes, limits.maxGroups].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new AiRequestError('ai-invalid-configuration');
  }
  const chunks = DiffFilterService.splitDiffByFile(diff).map(chunk => ({
    path: chunk.filename.replace(/^\.\//, ''), diff: chunk.content,
  })).sort((a, b) => compare(a.path, b.path));
  const paths = chunks.map(chunk => chunk.path);
  if (new Set([...paths, ...ignoredFiles]).size !== paths.length + ignoredFiles.length) {
    throw new AiRequestError('ai-invalid-request');
  }
  const files: ReviewFileCoverage[] = ignoredFiles.map(path => ({ path, status: 'SKIPPED', reason: 'IGNORE_RULE' }));
  const eligible = chunks.filter(chunk => {
    if (hasHunks(chunk.diff)) return true;
    files.push({ path: chunk.path, status: 'SKIPPED',
      reason: /^(?:Binary files |GIT binary patch)/m.test(chunk.diff) ? 'BINARY_DIFF' : 'NO_TEXT_CHANGES' });
    return false;
  });
  const index = new Map(paths.map(path => [path, path]));
  const edges = new Set<string>();
  const edge = (a: string, b: string) => JSON.stringify([a, b].sort(compare));
  const parsed = new Map(eligible.map(chunk => [chunk.path, inspectFileImports(
    (context?.changedSource?.filter(file => file.path === chunk.path).map(file => file.content).join('\n') ?? '')
    + '\n' + chunk.diff.split('\n').filter(line => /^[ +]/.test(line) && !line.startsWith('+++')).map(line => line.slice(1)).join('\n'), chunk.path)]));
  for (const chunk of eligible) {
    const source = (context?.changedSource?.filter(file => file.path === chunk.path).map(file => file.content).join('\n') ?? '')
      + '\n' + chunk.diff.split('\n').filter(line => /^[ +]/.test(line) && !line.startsWith('+++')).map(line => line.slice(1)).join('\n');
    for (const specifier of inspectFileImports(source, chunk.path).specifiers) {
      for (const resolved of resolveContextImport(specifier, chunk.path, index, null, parsed).paths) {
      if (resolved && resolved !== chunk.path) edges.add(edge(chunk.path, resolved));
      }
    }
  }
  const relation = (a: string, b: string) => edges.has(edge(a, b)) ? 100
    : scope(a) === scope(b) && stem(a) === stem(b) ? 80
    : posix.dirname(a) === posix.dirname(b) ? 10 : 0;
  const remaining = [...eligible];
  const groups: ReviewGroup[] = [];
  while (remaining.length) {
    // Start with the strongest pair so an unrelated alphabetically earlier file
    // cannot consume the space needed by a service and its test/caller.
    let seed = 0, strongest = -1;
    remaining.forEach((candidate, i) => {
      const strength = Math.max(0, ...remaining.filter((_, j) => i !== j).map(other => relation(candidate.path, other.path)));
      if (strength > strongest) { seed = i; strongest = strength; }
    });
    const members = [remaining.splice(seed, 1)[0]];
    let bytes = Buffer.byteLength(members[0].diff, 'utf8');
    while (members.length < limits.maxFiles) {
      // After related candidates, use remaining capacity for other files rather
      // than turning a small cross-directory PR into many paid requests.
      let best = -1, score = -1;
      remaining.forEach((candidate, i) => {
        if (bytes + 2 + Buffer.byteLength(candidate.diff, 'utf8') > limits.maxDiffBytes) return;
        const value = Math.max(...members.map(member => relation(member.path, candidate.path)));
        if (value > score) { best = i; score = value; }
      });
      if (best < 0) break;
      const [candidate] = remaining.splice(best, 1);
      members.push(candidate);
      bytes += 2 + Buffer.byteLength(candidate.diff, 'utf8');
    }
    members.sort((a, b) => compare(a.path, b.path));
    const groupDiff = members.map(member => member.diff).join('\n\n');
    const id = createHash('sha256').update(groupDiff).digest('hex');
    const group = { id, paths: members.map(member => member.path), diff: groupDiff };
    groups.push(group);
    files.push(...group.paths.map(path => ({ path, groupId: id, status: 'PENDING' as const })));
  }
  // No calls have run yet. Refuse a plan that would exceed the call budget.
  if (groups.length > limits.maxGroups) {
    for (const file of files) if (file.status === 'PENDING') { file.status = 'SKIPPED'; file.reason = 'GROUP_LIMIT'; }
    return { version: 1, groups: [], files: files.sort((a, b) => compare(a.path, b.path)) };
  }
  return { version: 1, groups, files: files.sort((a, b) => compare(a.path, b.path)) };
}

/** Keep exact-head changed source labeled separately, even for neighboring groups. */
export function contextForReviewGroup(context: ReviewContext | undefined, group: ReviewGroup): ReviewContext | undefined {
  if (!context) return undefined;
  const own = new Set(group.paths);
  const related = (path: string) => group.paths.some(member => scope(member) === scope(path) || stem(member) === stem(path));
  const relevance = (file: ReviewContext['files'][number]) =>
    file.reasons.some(reason => group.paths.some(path => reason.includes(path))) ? 100 : related(file.path) ? 50 : 0;
  const files = [...context.files].sort((a, b) => relevance(b) - relevance(a));
  const changedSource = [...(context.changedSource ?? [])].sort((a, b) =>
    Number(own.has(b.path)) - Number(own.has(a.path)) || Number(related(b.path)) - Number(related(a.path)));
  return { ...context, files, changedSource };
}

export function coverageForPlan(plan: ReviewGroupPlan): ReviewCoverage {
  return { version: 1, status: 'IN_PROGRESS', totalGroups: plan.groups.length, completedGroups: 0,
    files: plan.files.map(file => ({ ...file })) };
}
export function finishCoverage(coverage: ReviewCoverage): ReviewCoverage {
  const reviewed = coverage.files.filter(file => file.status === 'REVIEWED');
  return { ...coverage, completedGroups: new Set(reviewed.map(file => file.groupId)).size,
    status: coverage.files.every(file => file.status === 'REVIEWED' || file.reason === 'IGNORE_RULE')
      && !coverage.investigations?.some(item => item.status === 'PARTIAL') ? 'COMPLETE' : 'PARTIAL' };
}
