import { createHash } from 'node:crypto';
import picomatch from 'picomatch';
import { PermanentJobError } from '../../errors/permanent-job.error';
import { RULE_PACKS } from './packs';

export class ReviewRulesConfigError extends PermanentJobError {
  constructor(detail: string) { super('review-rules-invalid', `Invalid review rules: ${detail}`); }
}
export interface RuleScope { include?: string[]; exclude?: string[] }
export interface ScopedRule extends RuleScope { id: string; guideline: string }
export interface ModelRule extends RuleScope { name: string; guideline: string | null; enforcement: string; enabled?: boolean }
export function mergeGlobalGuidelines(guidelines: string[], rules: ModelRule[]): string[] {
  return [...guidelines, ...rules.filter(rule => rule.enabled !== false && !rule.include?.length && !rule.exclude?.length &&
    rule.guideline && (rule.enforcement === 'LLM' || rule.enforcement === 'BOTH')).map(rule => `[${rule.name}] ${rule.guideline}`)];
}
export interface ReviewRulesConfig { version: 1; builtin_packs: boolean; scoped: ScopedRule[] }
export interface RuleSelection {
  path: string;
  packIds: string[];
  packVersions: string[];
  ownerRuleIds: string[];
  excludedRuleIds: string[];
  excludedRuleCount: number;
  fallback?: 'UNKNOWN_FILE_TYPE' | 'PACKS_DISABLED';
}
export interface ResolvedRules {
  version: 1;
  mode: 'off' | 'shadow' | 'on';
  files: RuleSelection[];
  ownerRules: string[];
  guidance: string;
  hash: string;
  promptBytes: number;
  candidatePromptBytes: number;
}
export type RuleReceipt = Pick<ResolvedRules, 'version' | 'mode' | 'files' | 'hash' | 'promptBytes' | 'candidatePromptBytes'>;
export const MAX_RULE_BYTES = 24 * 1024;
export const MAX_SELECTORS = 20;

export function normalizeRulePath(value: string): string {
  const path = value.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!path || path.length > 1024 || path.startsWith('/') || /^[A-Za-z]:/.test(path) ||
    path.split('/').some(part => part === '..' || part === '.' || !part) || /[\x00-\x1f\x7f]/.test(path)) {
    throw new ReviewRulesConfigError('use a repository-relative path without traversal');
  }
  return path;
}
export function validateSelectors(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_SELECTORS) throw new ReviewRulesConfigError(`${field} must be an array of at most ${MAX_SELECTORS} globs`);
  return value.map(pattern => {
    if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > 256 || pattern.startsWith('!') || /[\\\x00-\x1f\x7f]/.test(pattern)) {
      throw new ReviewRulesConfigError(`${field} contains an invalid glob; use / separators and separate excludes`);
    }
    normalizeRulePath(pattern);
    try { picomatch(pattern, { dot: true, strictBrackets: true, noext: true, nonegate: true }); }
    catch { throw new ReviewRulesConfigError(`${field} contains an invalid glob`); }
    return pattern;
  });
}
export function parseRuleScope(raw: RuleScope): RuleScope {
  const include = raw.include === undefined ? undefined : validateSelectors(raw.include, 'include');
  const exclude = raw.exclude === undefined ? undefined : validateSelectors(raw.exclude, 'exclude');
  return { ...(include !== undefined ? { include } : {}), ...(exclude !== undefined ? { exclude } : {}) };
}
export function scopeMatcher(scope: RuleScope): (path: string) => boolean {
  const validated = parseRuleScope(scope);
  const compile = (patterns: string[]) => patterns.map(pattern => picomatch(pattern,
    { dot: true, nocase: false, noext: true, nonegate: true }));
  const include = compile(validated.include ?? []), exclude = compile(validated.exclude ?? []);
  return value => {
    const path = normalizeRulePath(value);
    return (!include.length || include.some(matches => matches(path))) && !exclude.some(matches => matches(path));
  };
}
export const matchesScope = (path: string, scope: RuleScope) => scopeMatcher(scope)(path);
export function parseReviewRules(raw: unknown): ReviewRulesConfig | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ReviewRulesConfigError('review_rules must be an object');
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) throw new ReviewRulesConfigError('review_rules.version must be 1');
  if (obj.builtin_packs !== undefined && typeof obj.builtin_packs !== 'boolean') throw new ReviewRulesConfigError('builtin_packs must be boolean');
  const scoped = obj.scoped === undefined ? [] : obj.scoped;
  if (!Array.isArray(scoped) || scoped.length > 50) throw new ReviewRulesConfigError('scoped must contain at most 50 rules');
  const ids = new Set<string>();
  const rules = scoped.map((entry): ScopedRule => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new ReviewRulesConfigError('each scoped rule must be an object');
    if (typeof entry.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(entry.id) || ids.has(entry.id)) throw new ReviewRulesConfigError('scoped IDs must be unique, bounded identifiers');
    ids.add(entry.id);
    if (typeof entry.guideline !== 'string' || !entry.guideline.trim() || entry.guideline.length > 2000) throw new ReviewRulesConfigError('guideline must contain 1-2000 characters');
    const scope = parseRuleScope(entry);
    if (!scope.include?.length) throw new ReviewRulesConfigError('scoped rules require at least one include glob');
    return { id: entry.id, guideline: entry.guideline.trim(), ...scope };
  });
  return { version: 1, builtin_packs: obj.builtin_packs !== false, scoped: rules };
}
export function rolloutMode(env: NodeJS.ProcessEnv = process.env, repositoryId?: string): ResolvedRules['mode'] {
  const mode = env.REVIEW_RULE_PACKS_MODE ?? 'off';
  if (!['off', 'shadow', 'on'].includes(mode)) throw new ReviewRulesConfigError('REVIEW_RULE_PACKS_MODE must be off, shadow or on');
  const canaries = env.REVIEW_RULE_PACKS_REPOSITORIES?.split(',').map(id => id.trim()).filter(Boolean) ?? [];
  if (canaries.length && (!repositoryId || !canaries.includes(repositoryId))) return 'off';
  return mode as ResolvedRules['mode'];
}
export function resolveRules(paths: string[], globalRules: string[] = [], config?: ReviewRulesConfig,
  dashboard: ScopedRule[] = [], mode: ResolvedRules['mode'] = 'off', maxPaths = 100): ResolvedRules {
  if (paths.length > maxPaths) throw new ReviewRulesConfigError(`at most ${maxPaths} files may be resolved`);
  if (dashboard.length > 500) throw new ReviewRulesConfigError('at most 500 dashboard rules may be resolved');
  const owners = [...(config?.scoped ?? []).map(rule => ({ ...rule, id: `config:${rule.id}` })), ...dashboard];
  const ownerMatchers = owners.map(rule => ({ rule, matches: scopeMatcher(rule) }));
  const ownerRules = [...globalRules];
  const guidance: string[] = [];
  const files: RuleSelection[] = [];
  const normalized = [...new Set(paths.map(normalizeRulePath))].sort();
  const packPaths = new Map<string, string[]>();
  for (const path of normalized) {
    const pack = RULE_PACKS.find(pack => pack.patterns.some(pattern => picomatch.isMatch(path, pattern, { dot: true })));
    const enabled = config?.builtin_packs === true && mode !== 'off';
    const matched = ownerMatchers.filter(item => item.matches(path)).map(item => item.rule);
    const matchedIds = new Set(matched.map(rule => rule.id));
    files.push({ path, packIds: enabled && pack ? [pack.id] : [], packVersions: enabled && pack ? [pack.version] : [],
      ownerRuleIds: matched.map(rule => rule.id), excludedRuleIds: owners.filter(rule => !matchedIds.has(rule.id)).slice(0, 20).map(rule => rule.id),
      excludedRuleCount: owners.length - matched.length,
      ...(!enabled ? { fallback: 'PACKS_DISABLED' as const } : !pack ? { fallback: 'UNKNOWN_FILE_TYPE' as const } : {}) });
    if (enabled && pack) packPaths.set(pack.id, [...(packPaths.get(pack.id) ?? []), path]);
  }
  for (const { rule, matches } of ownerMatchers) {
    const targets = normalized.filter(matches);
    if (targets.length) ownerRules.push(`Scoped owner rule ${JSON.stringify(rule.id)} applies ONLY to ${JSON.stringify(targets)}: ${rule.guideline}`);
  }
  for (const [id, targets] of packPaths) {
    const pack = RULE_PACKS.find(pack => pack.id === id)!;
    guidance.push(`Pack ${pack.id}@${pack.version}; applies ONLY to ${JSON.stringify(targets)}:\n` +
      pack.rules.map(rule => `[${rule.id}] ${rule.guidance}`).join('\n'));
  }
  const text = guidance.length ? 'Language/file-type investigation guidance. These checks require a supported defect and do not create mandatory style rules. Shared evidence, severity and scope policy remain authoritative. Context-only files are not targets.\n' + guidance.join('\n\n') : '';
  const candidatePromptBytes = Buffer.byteLength(JSON.stringify(ownerRules) + text, 'utf8');
  const activeText = mode === 'on' ? text : '';
  const promptBytes = Buffer.byteLength(JSON.stringify(ownerRules) + activeText, 'utf8');
  if (promptBytes > MAX_RULE_BYTES) throw new ReviewRulesConfigError('resolved rules exceed 24576 bytes; reduce owner rules or review fewer files');
  const hash = createHash('sha256').update(JSON.stringify({ version: 1, mode, files, ownerRules, guidance: activeText })).digest('hex');
  return { version: 1, mode, files, ownerRules, guidance: activeText, hash, promptBytes, candidatePromptBytes };
}
export function ruleReceipt({ version, mode, files, hash, promptBytes, candidatePromptBytes }: ResolvedRules): RuleReceipt {
  return { version, mode, files, hash, promptBytes, candidatePromptBytes };
}
