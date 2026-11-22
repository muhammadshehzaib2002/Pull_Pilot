/**
 * Single source of truth for finding severity and category.
 *
 * Previously the severity vocabulary lived in four divergent places (the
 * provider prompt, two `AiSuggestion` interfaces, the worker's sort map, the
 * frontend label maps) and two of them disagreed. Everything now derives from
 * this module so a new level or category only has to be added once.
 */

/** Severity levels, ordered most to least severe. */
export const FINDING_SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

/** Review categories. */
export const FINDING_CATEGORIES = [
  'SECURITY',
  'BUG',
  'CORRECTNESS',
  'PERFORMANCE',
  'ARCHITECTURE',
  'MAINTAINABILITY',
  'STYLE',
  'TESTING',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

/**
 * Where a finding came from. Optional provenance meta on `AiSuggestion`:
 * model findings and anything re-hydrated from stored JSON may omit it, while
 * the deterministic engines (repository rules, security probes) always stamp
 * theirs so the risk engine and the UI can explain, not guess, the source.
 */
export type FindingSource = 'LLM' | 'SAST' | 'SECRETS' | 'DEPENDENCIES' | 'RULES' | 'LINTER';

export interface FindingEvidence {
  version: 2;
  trigger: string;
  before: string;
  after: string;
  fixPreserves: string;
  /** Server-matched coordinates only. Matching a source line does not prove the inference. */
  references: Array<{ path: string; lineNumber: number; side: 'before' | 'after' | 'head' | 'context'; sourceLineHash: string }>;
}

export interface AiSuggestion {
  /** Server-verified exact added-line citation; never accept this field from a model directly. */
  verifiedAnchor?: string;
  filePath: string;
  lineNumber: number;
  agentType: FindingCategory;
  issue: string;
  /** Advice/code examples for manual review, never an authenticated replacement patch. */
  suggestion: string;
  priority: FindingSeverity;
  evidence?: FindingEvidence;
  /** Which engine produced this finding. Optional for backward compatibility. */
  source?: FindingSource;
  /** All detectors of the same deduplicated defect; corroboration adds no points. */
  sources?: FindingSource[];
  ruleKeys?: string[];
  /** Filled in by the risk engine after a deterministic finding lines up with a model finding. */
  corroborated?: boolean;
  /** POSSIBLE: the second check could not decide it; shown as "worth a look" and never scored. Only SECURITY ones are posted inline, labelled "Please check". */
  confidence?: 'POSSIBLE';
  /** Why the second check could not decide a POSSIBLE finding. */
  uncertainty?: string;
}

/**
 * Higher number = more severe. Used for both threshold filtering and sorting.
 */
export const SEVERITY_RANK: Record<FindingSeverity, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  INFO: 0,
};

const SEVERITY_ALIASES: Record<string, FindingSeverity> = {
  CRITICAL: 'CRITICAL',
  BLOCKER: 'CRITICAL',
  FATAL: 'CRITICAL',
  SEVERE: 'CRITICAL',
  HIGH: 'HIGH',
  MAJOR: 'HIGH',
  ERROR: 'HIGH',
  MEDIUM: 'MEDIUM',
  MODERATE: 'MEDIUM',
  NORMAL: 'MEDIUM',
  WARNING: 'MEDIUM',
  LOW: 'LOW',
  MINOR: 'LOW',
  INFO: 'INFO',
  INFORMATIONAL: 'INFO',
  NOTICE: 'INFO',
  TRIVIAL: 'INFO',
  NIT: 'INFO',
};

const CATEGORY_ALIASES: Record<string, FindingCategory> = {
  SECURITY: 'SECURITY',
  VULNERABILITY: 'SECURITY',
  VULN: 'SECURITY',
  BUG: 'BUG',
  BUG_RISK: 'BUG',
  DEFECT: 'BUG',
  REGRESSION: 'BUG',
  CORRECTNESS: 'CORRECTNESS',
  LOGIC: 'CORRECTNESS',
  VALIDATION: 'CORRECTNESS',
  TYPE_SAFETY: 'CORRECTNESS',
  PERFORMANCE: 'PERFORMANCE',
  OPTIMIZATION: 'PERFORMANCE',
  MEMORY: 'PERFORMANCE',
  ARCHITECTURE: 'ARCHITECTURE',
  DESIGN: 'ARCHITECTURE',
  MAINTAINABILITY: 'MAINTAINABILITY',
  MAINTAINABILITY_RISK: 'MAINTAINABILITY',
  CLEANUP: 'MAINTAINABILITY',
  READABILITY: 'MAINTAINABILITY',
  NAMING: 'MAINTAINABILITY',
  DUPLICATION: 'MAINTAINABILITY',
  STYLE: 'STYLE',
  FORMATTING: 'STYLE',
  TESTING: 'TESTING',
  TEST: 'TESTING',
  TESTS: 'TESTING',
  TEST_COVERAGE: 'TESTING',
};

/**
 * Models are inconsistent about casing and wording, so map anything
 * recognisable onto the canonical vocabulary. Returns null when the value is
 * unusable so callers can decide whether to drop or default the finding.
 */
export function normalizeSeverity(value: unknown): FindingSeverity | null {
  if (typeof value !== 'string') return null;
  return SEVERITY_ALIASES[value.trim().toUpperCase()] ?? null;
}

export function normalizeCategory(value: unknown): FindingCategory | null {
  if (typeof value !== 'string') return null;
  return CATEGORY_ALIASES[value.trim().toUpperCase().replace(/[\s-]+/g, '_')] ?? null;
}

/** Sorts most severe first. Never mutates the input. */
export function sortBySeverity<T extends { priority: string }>(findings: T[]): T[] {
  return findings
    .slice()
    .sort(
      (a, b) =>
        (SEVERITY_RANK[normalizeSeverity(b.priority) ?? 'INFO'] ?? 0) -
        (SEVERITY_RANK[normalizeSeverity(a.priority) ?? 'INFO'] ?? 0),
    );
}

/**
 * Drops anything that is not a usable finding and coerces severity/category
 * onto the canonical vocabulary.
 *
 * Every provider runs its parsed JSON through this. Without it an unknown
 * `priority` string ranks as 0 and silently disappears behind any raised
 * `min_severity`, which is exactly the bug that made `min_severity: critical`
 * return nothing.
 */
export function normalizeSuggestions(raw: unknown): AiSuggestion[] {
  if (!Array.isArray(raw)) return [];

  const out: AiSuggestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;

    const filePath = typeof s.filePath === 'string' ? s.filePath.trim() : '';
    const issue = typeof s.issue === 'string' ? s.issue.trim() : '';
    const suggestion = typeof s.suggestion === 'string' ? s.suggestion.trim() : '';
    // Without these the finding cannot be rendered or acted on.
    if (!filePath || !issue || !suggestion) continue;

    const lineNumber = Number.isSafeInteger(s.lineNumber) && Number(s.lineNumber) > 0 && Number(s.lineNumber) <= 2147483647 ? Number(s.lineNumber) : 0;

    // An unrecognised severity is treated as INFO rather than dropped: the
    // reviewer still sees the finding, and INFO is below the default
    // threshold so it will not clutter reviews unless asked for.
    out.push({
      filePath,
      lineNumber,
      issue,
      suggestion,
      agentType: normalizeCategory(s.agentType) ?? 'MAINTAINABILITY',
      priority: normalizeSeverity(s.priority) ?? 'INFO',
    });
  }
  return out;
}

/** Only for trusted persisted results; providers still use normalizeSuggestions. */
export function normalizeStoredSuggestions(raw: unknown): AiSuggestion[] {
  if (!Array.isArray(raw)) return [];
  const allowed: FindingSource[] = ['LLM', 'RULES', 'SAST', 'SECRETS', 'DEPENDENCIES', 'LINTER'];
  return raw.flatMap(value => {
    const normalized = normalizeSuggestions([value])[0];
    if (!normalized) return [];
    const stored = value as Record<string, unknown>;
    const evidence = readStoredEvidence(stored.evidence);
    if (evidence) normalized.evidence = evidence;
    if (typeof stored.verifiedAnchor === 'string' && /^a1_[a-f0-9]{32}$/.test(stored.verifiedAnchor)) normalized.verifiedAnchor = stored.verifiedAnchor;
    if (allowed.includes(stored.source as FindingSource)) normalized.source = stored.source as FindingSource;
    if (Array.isArray(stored.sources)) normalized.sources = [...new Set(stored.sources.filter((s): s is FindingSource => allowed.includes(s as FindingSource)))];
    if (stored.corroborated === true) normalized.corroborated = true;
    if (stored.confidence === 'POSSIBLE') normalized.confidence = 'POSSIBLE';
    if (typeof stored.uncertainty === 'string' && stored.uncertainty.trim()) normalized.uncertainty = stored.uncertainty.trim().slice(0, 600);
    if (Array.isArray(stored.ruleKeys) || typeof stored.ruleKey === 'string') {
      const plural = Array.isArray(stored.ruleKeys)
        ? stored.ruleKeys.filter((s): s is string => typeof s === 'string' && s.length <= 120) : [];
      // Apply the cap after folding the alias so a second normalization cannot
      // drop a 21st key that the first pass just appended.
      normalized.ruleKeys = [...new Set([...plural, ...(typeof stored.ruleKey === 'string' ? [stored.ruleKey.slice(0, 120)] : [])])].slice(0, 20);
    }
    return [normalized];
  });
}

/** Stored server metadata only; raw provider normalization deliberately discards it. */
function readStoredEvidence(value: unknown): FindingEvidence | undefined {
  if (!value || typeof value !== 'object') return;
  const item = value as Record<string, unknown>;
  if (item.version !== 2 || !['trigger', 'before', 'after', 'fixPreserves'].every(field =>
    typeof item[field] === 'string' && Boolean((item[field] as string).trim()) && (item[field] as string).length <= 400)) return;
  if (!Array.isArray(item.references) || item.references.length < 1 || item.references.length > 3) return;
  const references: FindingEvidence['references'] = [];
  for (const raw of item.references) {
    if (!raw || typeof raw !== 'object') return;
    const ref = raw as Record<string, unknown>;
    if (typeof ref.path !== 'string' || !ref.path || ref.path.length > 1024 || ref.path.startsWith('/') ||
      /[\\\x00-\x1f]/.test(ref.path) || ref.path.split('/').some(part => part === '..' || part === '.') ||
      !Number.isSafeInteger(ref.lineNumber) || Number(ref.lineNumber) < 1 ||
      !['before', 'after', 'head', 'context'].includes(String(ref.side)) ||
      typeof ref.sourceLineHash !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sourceLineHash)) return;
    references.push({ path: ref.path, lineNumber: ref.lineNumber as number,
      side: ref.side as FindingEvidence['references'][number]['side'], sourceLineHash: ref.sourceLineHash });
  }
  return { version: 2, trigger: item.trigger as string, before: item.before as string, after: item.after as string,
    fixPreserves: item.fixPreserves as string, references };
}
