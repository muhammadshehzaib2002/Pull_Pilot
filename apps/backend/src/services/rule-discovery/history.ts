import type { DiscoveredRule, DiscoveryCommit } from './types';
import { STEERING, clean, escapeGlob, isTestPath, makeRule } from './shared';

export const MIN_THEME_FIXES = 2;
export const MIN_HOTSPOT_FIXES = 3;
export const MAX_HOTSPOTS = 5;

const FIX = /^(fix|bugfix|hotfix)(\([^)]*\))?!?:|^(fix(es|ed)?|bug|hotfix)\b/i;
// Fixes to tooling, tests or docs teach nothing about the product code.
const NOT_PRODUCT = /^(fix|bugfix|hotfix)\((tests?|ci|build|docs?|lint|deps?|e2e|spec)\)|\b(typo|lint|eslint|prettier|formatting|flaky|failing tests?|test (fixture|setup)|ci pipeline|readme)\b/i;
const NOISE_FILE = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|CHANGELOG\.md|README\.md)$|^docs\/|\.(md|lock|snap|svg|png|jpg)$/i;

const THEMES: { id: string; pattern: RegExp; lesson: string }[] = [
  { id: 'soft-delete', pattern: /soft[- ]?delet|deleted (users?|accounts?|rows?|records?)|deletedAt|deleted_at/i,
    lesson: 'Deleted records have leaked into results here before. Check that new reads leave out soft-deleted rows.' },
  { id: 'time', pattern: /time ?zone|\btz\b|\butc\b|\bbst\b|\bdst\b|daylight|date[- ]only|off[- ]by[- ]one day|yesterday|midnight/i,
    lesson: 'Date and timezone handling has broken here before. Check new date logic for the wrong timezone and day-boundary mistakes.' },
  { id: 'concurrency', pattern: /\brace\b|concurren|duplicate|double[- ]?(charge|count|reward|submit|insert|create)|twice|P2002|unique constraint|idempoten/i,
    lesson: 'Concurrent or repeated requests have caused duplicates or crashes here before. Check new writes for check-then-act races and repeat safety.' },
  { id: 'access', pattern: /ownership|another user|other users?'?|\bleak|\bidor\b|tenant|unauthori[sz]ed|permission|access control|\b40[13]\b/i,
    lesson: 'Access control has had holes here before. Check that new reads and writes are limited to the caller\'s own data and role.' },
  { id: 'validation', pattern: /validat|accept(s|ed)? (empty|invalid|blank|zero)|sanitiz|reject(s|ed)? valid/i,
    lesson: 'Input validation has let bad values through here before. Check that new fields reject empty, out-of-range and meaningless values.' },
  { id: 'money', pattern: /refund|charge|payment|invoice|price|amount|currency|rounding|subscription/i,
    lesson: 'Payment and amount handling has needed fixes here before. Check new money logic for rounding, double charging and state changes.' },
];

const SOURCE_FILE = /\.(c|m)?[jt]sx?$|\.(py|go|rb|java|kt|cs|php|rs|swift|prisma|sql)$/i;
const isSourceFile = (path: string) => SOURCE_FILE.test(path) && !NOISE_FILE.test(path) && !isTestPath(path);
/** A fix commit whose changed files are known but include no product source fixed docs or tooling, not the product. */
export const isFixCommit = (commit: DiscoveryCommit) => FIX.test(commit.subject) && !NOT_PRODUCT.test(commit.subject)
  && (commit.files === undefined || commit.files.some(isSourceFile));
const quote = (subject: string) => JSON.stringify(clean(subject, 90));

/** Lessons from the kinds of bug the project keeps fixing, and the files that keep needing fixes. */
export function learnFromFixCommits(commits: DiscoveryCommit[]): DiscoveredRule[] {
  const fixes = commits.filter(isFixCommit).filter(commit => !STEERING.test(commit.subject + ' ' + (commit.body ?? '')));
  const rules: DiscoveredRule[] = [];
  for (const theme of THEMES) {
    const matched = fixes.filter(commit => theme.pattern.test(commit.subject + ' ' + (commit.body ?? '').slice(0, 500)));
    if (matched.length < MIN_THEME_FIXES) continue;
    rules.push(makeRule({ source: 'FIX_HISTORY', confidence: matched.length >= 4 ? 'HIGH' : 'MEDIUM', guideline: theme.lesson,
      evidence: `${matched.length} past fixes, e.g. ${matched.slice(0, 3).map(commit => quote(commit.subject)).join('; ')}` }));
  }
  const touched = new Map<string, DiscoveryCommit[]>();
  for (const commit of fixes) for (const file of new Set(commit.files ?? [])) {
    if (!isSourceFile(file)) continue;
    touched.set(file, [...(touched.get(file) ?? []), commit]);
  }
  const hotspots = [...touched].filter(([, list]) => list.length >= MIN_HOTSPOT_FIXES)
    .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_HOTSPOTS);
  for (const [path, list] of hotspots) {
    rules.push(makeRule({ source: 'FIX_HISTORY', confidence: 'MEDIUM', include: [escapeGlob(path)],
      guideline: `This file has needed ${list.length} bug fixes. Check changes here against the ways it broke before.`,
      evidence: `Earlier fixes: ${list.slice(0, 3).map(commit => quote(commit.subject)).join('; ')}` }));
  }
  return rules;
}
