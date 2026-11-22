import type { FindingCategory, FindingSeverity } from '../ai/finding-taxonomy';
import type { LinterKind, RawLinterResult } from './types';

/**
 * Shared, defensive output parsing. Tool output is untrusted: every field is
 * type-checked, nothing is evaluated, and a malformed report throws so the
 * caller records the tool as FAILED (UNPARSABLE_OUTPUT), never as clean.
 */

export class UnparsableOutputError extends Error {
  constructor() { super('Linter output could not be parsed'); }
}

/** Upper bound on raw results read from one report before filtering. */
export const MAX_RAW_RESULTS = 2000;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const str = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;

export const int = (value: unknown): number | undefined => {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
};

/** Parses one JSON document, tolerating a banner before/after it. */
export function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new UnparsableOutputError();
  try { return JSON.parse(trimmed); } catch { /* fall through */ }
  const starts = [trimmed.indexOf('{'), trimmed.indexOf('[')].filter(i => i >= 0);
  if (!starts.length) throw new UnparsableOutputError();
  const start = Math.min(...starts);
  const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (end <= start) throw new UnparsableOutputError();
  try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { throw new UnparsableOutputError(); }
}

/** Newline-delimited JSON; non-JSON lines (log noise) are ignored, but at least one valid line or none at all. */
export function parseJsonLines(text: string): unknown[] {
  const out: unknown[] = [];
  let invalid = 0;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (!t.startsWith('{') && !t.startsWith('[')) continue;
    try { out.push(JSON.parse(t)); } catch { invalid += 1; }
    if (out.length >= MAX_RAW_RESULTS) break;
  }
  if (invalid > 0 && out.length === 0) throw new UnparsableOutputError();
  return out;
}

export function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new UnparsableOutputError();
  return value.slice(0, MAX_RAW_RESULTS);
}

/** Collapses whitespace and bounds a message; strips control characters. */
export function cleanMessage(value: unknown, max = 300): string {
  const text = (typeof value === 'string' ? value : '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/** Severity words used across tools, mapped onto the shared taxonomy by tool kind. */
export function mapLevel(level: unknown, kind: LinterKind): FindingSeverity {
  const word = String(level ?? '').toLowerCase();
  if (kind === 'SECURITY') {
    if (['critical', 'blocker'].includes(word)) return 'CRITICAL';
    if (['high', 'error', 'severe'].includes(word)) return 'HIGH';
    if (['medium', 'warning', 'moderate', 'major'].includes(word)) return 'MEDIUM';
    if (['low', 'note', 'minor', 'info', 'information', 'informational'].includes(word)) return 'LOW';
    return 'MEDIUM';
  }
  if (['fatal', 'error', 'critical', 'high', 'blocker'].includes(word)) return 'MEDIUM';
  if (['warning', 'warn', 'medium', 'major'].includes(word)) return 'LOW';
  return 'INFO';
}

export function result(path: unknown, line: unknown, ruleId: unknown, severity: FindingSeverity,
  category: FindingCategory, message: unknown): RawLinterResult | null {
  const p = str(path);
  const rule = typeof ruleId === 'number' ? String(ruleId) : str(ruleId);
  if (!p || !rule) return null;
  return { path: p, line: int(line) ?? 0, ruleId: cleanMessage(rule, 120), severity, category, message: cleanMessage(message) || rule };
}

export function compact(items: Array<RawLinterResult | null>): RawLinterResult[] {
  return items.filter((item): item is RawLinterResult => item !== null).slice(0, MAX_RAW_RESULTS);
}

export interface SarifOptions {
  kind: LinterKind;
  /** Category for a result; defaults to SECURITY for security tools and BUG otherwise. */
  category?: (ruleId: string, level: string, rule: Record<string, unknown> | undefined) => FindingCategory;
  /** Severity override, e.g. from rule properties. */
  severity?: (ruleId: string, level: string, rule: Record<string, unknown> | undefined) => FindingSeverity;
  /** Rule label shown to users, e.g. a rule name instead of a numeric id. */
  displayRule?: (ruleId: string, rule: Record<string, unknown> | undefined) => string;
}

/** SARIF 2.1.0: results[].ruleId/level/message.text/locations[0].physicalLocation. */
export function parseSarif(text: string, options: SarifOptions): RawLinterResult[] {
  const doc = parseJson(text);
  if (!isObject(doc) || !Array.isArray(doc.runs)) throw new UnparsableOutputError();
  const out: Array<RawLinterResult | null> = [];
  for (const run of doc.runs) {
    if (!isObject(run)) throw new UnparsableOutputError();
    const driver = isObject(run.tool) && isObject(run.tool.driver) ? run.tool.driver : undefined;
    const rules = new Map<string, Record<string, unknown>>();
    for (const rule of Array.isArray(driver?.rules) ? driver!.rules as unknown[] : []) {
      if (isObject(rule) && typeof rule.id === 'string') rules.set(rule.id, rule);
    }
    if (run.results === undefined || run.results === null) continue;
    if (!Array.isArray(run.results)) throw new UnparsableOutputError();
    for (const item of run.results.slice(0, MAX_RAW_RESULTS)) {
      if (!isObject(item)) continue;
      const ruleIndex = int(item.ruleIndex);
      const indexedRule = ruleIndex !== undefined && Array.isArray(driver?.rules) ? (driver!.rules as unknown[])[ruleIndex] : undefined;
      const ruleId = str(item.ruleId) ?? (isObject(indexedRule) ? str(indexedRule.id) : undefined) ?? (isObject(item.rule) ? str(item.rule.id) : undefined);
      if (!ruleId) continue;
      const rule = rules.get(ruleId) ?? (isObject(indexedRule) ? indexedRule : undefined);
      const defaultLevel = isObject(rule?.defaultConfiguration) ? str(rule!.defaultConfiguration.level) : undefined;
      const level = str(item.level) ?? defaultLevel ?? 'warning';
      const message = isObject(item.message) ? (str(item.message.text) ?? str(item.message.markdown)) : undefined;
      const location = Array.isArray(item.locations) ? item.locations[0] : undefined;
      const physical = isObject(location) && isObject(location.physicalLocation) ? location.physicalLocation : undefined;
      const artifact = isObject(physical?.artifactLocation) ? physical!.artifactLocation : undefined;
      const region = isObject(physical?.region) ? physical!.region : undefined;
      const uri = str(artifact?.uri);
      if (!uri) continue;
      const shortDescription = isObject(rule?.shortDescription) ? str(rule!.shortDescription.text) : undefined;
      const severity = options.severity?.(ruleId, level, rule) ?? mapLevel(level, options.kind);
      const category = options.category?.(ruleId, level, rule) ?? (options.kind === 'SECURITY' ? 'SECURITY' : 'BUG');
      out.push(result(uri, region?.startLine, options.displayRule?.(ruleId, rule) ?? ruleId, severity, category, message || shortDescription || ruleId));
    }
  }
  return compact(out);
}

/**
 * GitHub workflow-command annotations, used by Biome and Oxlint:
 * `::error title=lint/x,file=a.js,line=3,endLine=3,col=1,endColumn=4::message`.
 */
export function parseGithubAnnotations(text: string, kind: LinterKind,
  rule: (title: string | undefined, message: string) => { ruleId: string; message: string }): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  let recognised = 0;
  for (const line of text.split(/\r?\n/)) {
    const match = /^::(error|warning|notice|debug)\s*([^:]*)::(.*)$/.exec(line.trim());
    if (!match) continue;
    recognised += 1;
    const props = new Map<string, string>();
    for (const part of match[2].split(',')) {
      const eq = part.indexOf('=');
      if (eq > 0) props.set(part.slice(0, eq).trim(), decodeAnnotation(part.slice(eq + 1)));
    }
    const message = decodeAnnotation(match[3]);
    const { ruleId, message: text } = rule(props.get('title'), message);
    out.push(result(props.get('file'), props.get('line'), ruleId, mapLevel(match[1], kind), kind === 'SECURITY' ? 'SECURITY' : 'BUG', text));
    if (recognised >= MAX_RAW_RESULTS) break;
  }
  return compact(out);
}

function decodeAnnotation(value: string): string {
  return value.replace(/%0D/gi, '\r').replace(/%0A/gi, '\n').replace(/%3A/gi, ':').replace(/%2C/gi, ',').replace(/%25/g, '%');
}

/** Decodes the small set of XML entities cppcheck emits in attribute values. */
export function xmlAttr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  if (!match) return undefined;
  return match[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
