import type { FindingCategory, FindingSeverity } from '../ai/finding-taxonomy';
import type { RawLinterResult } from './types';
import {
  UnparsableOutputError, asArray, cleanMessage, compact, int, isObject, mapLevel, parseGithubAnnotations,
  parseJson, parseJsonLines, parseSarif, result, str, xmlAttr, MAX_RAW_RESULTS,
} from './parse-common';

/**
 * One parser per tool output format. Each takes the raw report text and
 * returns raw results; it throws UnparsableOutputError for anything that is
 * not the expected shape. Secret scanners never copy the matched secret into
 * a message — only the detector / rule name.
 */

const securityLevel = (level: unknown): FindingSeverity => mapLevel(level, 'SECURITY');
const qualityLevel = (level: unknown): FindingSeverity => mapLevel(level, 'QUALITY');

// ---------- secrets ----------

export function parseGitleaksSarif(text: string): RawLinterResult[] {
  return parseSarif(text, { kind: 'SECURITY', severity: () => 'HIGH' }).map(r => ({
    ...r, message: `Possible hardcoded secret (${r.ruleId}); value redacted.`,
  }));
}

export function parseTrufflehog(text: string): RawLinterResult[] {
  return compact(parseJsonLines(text).map(item => {
    if (!isObject(item) || typeof item.DetectorName !== 'string') return null;
    const meta = isObject(item.SourceMetadata) && isObject(item.SourceMetadata.Data) ? item.SourceMetadata.Data : undefined;
    const fs = meta && isObject(meta.Filesystem) ? meta.Filesystem : undefined;
    const verified = item.Verified === true;
    return result(fs?.file, fs?.line, item.DetectorName, verified ? 'CRITICAL' : 'HIGH', 'SECURITY',
      `Possible ${cleanMessage(item.DetectorName, 60)} credential${verified ? ' (verified)' : ''}; value redacted.`);
  }));
}

export function parseDetectSecrets(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  if (!isObject(doc) || !isObject(doc.results)) throw new UnparsableOutputError();
  const out: Array<RawLinterResult | null> = [];
  for (const [file, entries] of Object.entries(doc.results)) {
    if (!Array.isArray(entries)) throw new UnparsableOutputError();
    for (const entry of entries) {
      if (!isObject(entry)) continue;
      const type = str(entry.type);
      out.push(result(str(entry.filename) ?? file, entry.line_number, type, 'HIGH', 'SECURITY',
        `Possible hardcoded secret (${cleanMessage(type, 60)}); value redacted.`));
    }
  }
  return compact(out);
}

// ---------- language security ----------

export function parseBandit(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  if (!isObject(doc) || !Array.isArray(doc.results)) throw new UnparsableOutputError();
  return compact(asArray(doc.results).map(item => {
    if (!isObject(item)) return null;
    const cwe = isObject(item.issue_cwe) && int(item.issue_cwe.id) ? ` (CWE-${int(item.issue_cwe.id)})` : '';
    const confidence = String(item.issue_confidence ?? '').toUpperCase();
    // Low-confidence matches are reported one level lower.
    let severity = securityLevel(item.issue_severity);
    if (confidence === 'LOW' && severity !== 'LOW') severity = severity === 'CRITICAL' ? 'HIGH' : severity === 'HIGH' ? 'MEDIUM' : 'LOW';
    return result(item.filename, item.line_number, item.test_id, severity, 'SECURITY', `${cleanMessage(item.issue_text)}${cwe}`);
  }));
}

export const parseGosecSarif = (text: string) => parseSarif(text, { kind: 'SECURITY' });
export const parseNjsscanSarif = (text: string) => parseSarif(text, { kind: 'SECURITY' });
export const parseFlawfinderSarif = (text: string) => parseSarif(text, {
  kind: 'SECURITY',
  // Flawfinder levels 0-5 arrive as SARIF levels; level 1 ("note") is mostly advisory.
  severity: (_rule, level) => level === 'error' ? 'HIGH' : level === 'warning' ? 'MEDIUM' : 'LOW',
});
/** Psalm uses numeric issue codes as SARIF rule ids; the rule name (TaintedSql...) is the useful label. */
const psalmName = (ruleId: string, rule: Record<string, unknown> | undefined) => str(rule?.name) ?? ruleId;
export const parsePsalmSarif = (text: string) => parseSarif(text, {
  kind: 'SECURITY',
  displayRule: psalmName,
  category: (ruleId, _level, rule) => psalmName(ruleId, rule).startsWith('Tainted') ? 'SECURITY' : 'BUG',
  severity: (ruleId, level, rule) => psalmName(ruleId, rule).startsWith('Tainted') ? securityLevel(level) : 'MEDIUM',
});
export const parseZizmorSarif = (text: string) => parseSarif(text, { kind: 'SECURITY' });
export const parseKubeLinterSarif = (text: string) => parseSarif(text, { kind: 'SECURITY' });
export const parseTrivySarif = (text: string) => parseSarif(text, {
  kind: 'SECURITY',
  severity: (_rule, level, rule) => {
    const props = isObject(rule?.properties) ? rule!.properties : undefined;
    const tags = Array.isArray(props?.tags) ? (props!.tags as unknown[]).map(String) : [];
    const named = tags.find(tag => /^(CRITICAL|HIGH|MEDIUM|LOW)$/.test(tag));
    return named ? named as FindingSeverity : securityLevel(level);
  },
});
export const parseKicsSarif = (text: string) => parseSarif(text, { kind: 'SECURITY' });

export function parseCheckov(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  const reports = Array.isArray(doc) ? doc : [doc];
  const out: Array<RawLinterResult | null> = [];
  for (const report of reports) {
    if (!isObject(report)) throw new UnparsableOutputError();
    // A run with nothing to check prints only a summary object.
    if (report.results === undefined) continue;
    if (!isObject(report.results)) throw new UnparsableOutputError();
    const failed = report.results.failed_checks ?? [];
    for (const check of asArray(failed)) {
      if (!isObject(check)) continue;
      const range = Array.isArray(check.file_line_range) ? check.file_line_range : [];
      const severity = typeof check.severity === 'string' ? securityLevel(check.severity) : 'MEDIUM';
      out.push(result(check.repo_file_path ?? check.file_path, range[0], check.check_id, severity, 'SECURITY', check.check_name));
    }
  }
  return compact(out);
}

// ---------- JavaScript / TypeScript / web ----------

export function parseEslint(text: string): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  for (const file of asArray(parseJson(text))) {
    if (!isObject(file) || !Array.isArray(file.messages)) throw new UnparsableOutputError();
    for (const message of file.messages) {
      // Parse errors have no rule and are not findings about the change.
      if (!isObject(message) || typeof message.ruleId !== 'string' || message.fatal === true) continue;
      const security = message.ruleId.startsWith('security/');
      out.push(result(file.filePath, message.line, message.ruleId,
        security ? (message.severity === 2 ? 'HIGH' : 'MEDIUM') : (message.severity === 2 ? 'MEDIUM' : 'LOW'),
        security ? 'SECURITY' : 'BUG', message.message));
    }
  }
  return compact(out);
}

export function parseBiomeGithub(text: string): RawLinterResult[] {
  return parseGithubAnnotations(text, 'QUALITY', (title, message) => ({ ruleId: title || 'biome', message }));
}

export function parseOxlintGithub(text: string): RawLinterResult[] {
  return parseGithubAnnotations(text, 'QUALITY', (title, message) => {
    // "eslint(no-debugger): `debugger` statement is not allowed"
    const match = /^([\w-]+\([\w/@-]+\))\s*:?\s*(.*)$/.exec(message);
    if (match) return { ruleId: match[1], message: match[2] || match[1] };
    return { ruleId: title && title !== 'oxlint' ? title : 'oxlint', message };
  });
}

export function parseStylelint(text: string): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  for (const file of asArray(parseJson(text))) {
    if (!isObject(file) || !Array.isArray(file.warnings)) throw new UnparsableOutputError();
    for (const warning of file.warnings) {
      if (!isObject(warning)) continue;
      out.push(result(file.source, warning.line, warning.rule, warning.severity === 'error' ? 'LOW' : 'INFO', 'STYLE',
        cleanMessage(warning.text).replace(/\s*\([\w/@-]+\)$/, '')));
    }
  }
  return compact(out);
}

export function parseHtmlhint(text: string): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  for (const file of asArray(parseJson(text))) {
    if (!isObject(file) || !Array.isArray(file.messages)) throw new UnparsableOutputError();
    for (const message of file.messages) {
      if (!isObject(message)) continue;
      const rule = isObject(message.rule) ? str(message.rule.id) : undefined;
      out.push(result(file.file, message.line, rule, message.type === 'error' ? 'LOW' : 'INFO', 'BUG', message.message));
    }
  }
  return compact(out);
}

// ---------- Python ----------

export function parseRuff(text: string): RawLinterResult[] {
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const location = isObject(item.location) ? item.location : undefined;
    const code = str(item.code) ?? 'syntax-error';
    // F (pyflakes) and E9 are definite errors; B (bugbear) and the rest are likely bugs.
    const severity: FindingSeverity = /^(F8|E9)/.test(code) || code === 'syntax-error' ? 'MEDIUM' : 'LOW';
    return result(item.filename, location?.row, code, severity, 'BUG', item.message);
  }));
}

export function parsePylint(text: string): RawLinterResult[] {
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const type = String(item.type ?? '');
    const severity: FindingSeverity = type === 'error' || type === 'fatal' ? 'MEDIUM' : type === 'warning' ? 'LOW' : 'INFO';
    const category: FindingCategory = type === 'convention' ? 'STYLE' : type === 'refactor' ? 'MAINTAINABILITY' : 'BUG';
    const id = str(item['message-id']);
    const symbol = str(item.symbol);
    return result(item.path, item.line, id && symbol ? `${id}(${symbol})` : id ?? symbol, severity, category, item.message);
  }));
}

export function parseMypy(text: string): RawLinterResult[] {
  return compact(parseJsonLines(text).map(item => {
    if (!isObject(item)) return null;
    const severity = String(item.severity ?? 'error');
    if (severity === 'note') return null;
    return result(item.file, item.line, str(item.code) ?? 'mypy', severity === 'error' ? 'MEDIUM' : 'LOW', 'BUG', item.message);
  }));
}

// ---------- Go ----------

export function parseRevive(text: string): RawLinterResult[] {
  if (!text.trim()) return [];
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const position = isObject(item.Position) && isObject(item.Position.Start) ? item.Position.Start : undefined;
    return result(position?.Filename, position?.Line, item.RuleName, item.Severity === 'error' ? 'LOW' : 'INFO',
      item.Category === 'style' || item.Category === 'naming' || item.Category === 'comments' ? 'STYLE' : 'BUG', item.Failure);
  }));
}

// ---------- Ruby / PHP ----------

export function parseRubocop(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  if (!isObject(doc) || !Array.isArray(doc.files)) throw new UnparsableOutputError();
  const out: Array<RawLinterResult | null> = [];
  for (const file of doc.files) {
    if (!isObject(file) || !Array.isArray(file.offenses)) throw new UnparsableOutputError();
    for (const offense of file.offenses) {
      if (!isObject(offense)) continue;
      const cop = str(offense.cop_name) ?? 'rubocop';
      const location = isObject(offense.location) ? offense.location : undefined;
      const security = cop.startsWith('Security/');
      const level = String(offense.severity ?? '');
      const severity: FindingSeverity = security ? 'MEDIUM' : level === 'fatal' || level === 'error' ? 'MEDIUM' : level === 'warning' ? 'LOW' : 'INFO';
      const category: FindingCategory = security ? 'SECURITY' : cop.startsWith('Lint/') ? 'BUG' : cop.startsWith('Style/') || cop.startsWith('Layout/') ? 'STYLE' : 'MAINTAINABILITY';
      out.push(result(file.path, location?.start_line ?? location?.line, cop, severity, category,
        cleanMessage(offense.message).replace(new RegExp(`^${cop.replace(/[/.]/g, '\\$&')}:\\s*`), '')));
    }
  }
  return compact(out);
}

export function parsePhpstan(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  if (!isObject(doc) || !isObject(doc.files)) {
    // PHPStan prints `"files":[]` when there is nothing to report.
    if (isObject(doc) && Array.isArray(doc.files)) return [];
    throw new UnparsableOutputError();
  }
  const out: Array<RawLinterResult | null> = [];
  for (const [path, file] of Object.entries(doc.files)) {
    if (!isObject(file) || !Array.isArray(file.messages)) throw new UnparsableOutputError();
    for (const message of file.messages) {
      if (!isObject(message)) continue;
      out.push(result(path, message.line, str(message.identifier) ?? 'phpstan', 'MEDIUM', 'BUG', message.message));
    }
  }
  return compact(out);
}

export function parsePhpcs(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  if (!isObject(doc) || !isObject(doc.files)) throw new UnparsableOutputError();
  const out: Array<RawLinterResult | null> = [];
  for (const [path, file] of Object.entries(doc.files)) {
    if (!isObject(file) || !Array.isArray(file.messages)) throw new UnparsableOutputError();
    for (const message of file.messages) {
      if (!isObject(message)) continue;
      out.push(result(path, message.line, message.source, message.type === 'ERROR' ? 'LOW' : 'INFO', 'STYLE', message.message));
    }
  }
  return compact(out);
}

// ---------- JVM ----------

export const parsePmdSarif = (text: string) => parseSarif(text, {
  kind: 'QUALITY',
  // PMD priorities 1-2 arrive as "error", 3 as "warning", 4-5 as "note".
  severity: (_rule, level) => level === 'error' ? 'MEDIUM' : level === 'warning' ? 'LOW' : 'INFO',
  category: ruleId => /Security|Hardcoded|Insecure/i.test(ruleId) ? 'SECURITY' : 'BUG',
});
export const parseCheckstyleSarif = (text: string) => parseSarif(text, {
  kind: 'QUALITY', severity: (_rule, level) => level === 'error' ? 'LOW' : 'INFO', category: () => 'MAINTAINABILITY',
});
export const parseKtlintSarif = (text: string) => parseSarif(text, { kind: 'QUALITY', severity: () => 'INFO', category: () => 'STYLE' });
export const parseDetektSarif = (text: string) => parseSarif(text, {
  kind: 'QUALITY',
  severity: (_rule, level) => level === 'error' ? 'LOW' : 'INFO',
  category: ruleId => /potential-bugs|exceptions|coroutines/.test(ruleId) ? 'BUG' : /style|naming|formatting/.test(ruleId) ? 'STYLE' : 'MAINTAINABILITY',
});

// ---------- C / C++ ----------

/** cppcheck --xml --xml-version=2. */
export function parseCppcheckXml(text: string): RawLinterResult[] {
  if (!/<results[\s>]/.test(text)) throw new UnparsableOutputError();
  const out: Array<RawLinterResult | null> = [];
  const errorPattern = /<error\s([^>]*?)(\/>|>([\s\S]*?)<\/error>)/g;
  let match: RegExpExecArray | null;
  while ((match = errorPattern.exec(text)) && out.length < MAX_RAW_RESULTS) {
    const attrs = match[1];
    const id = xmlAttr(attrs, 'id');
    const severity = xmlAttr(attrs, 'severity') ?? '';
    if (!id || severity === 'information' || id === 'missingInclude' || id === 'missingIncludeSystem') continue;
    const location = match[3] ? /<location\s([^>]*?)\/?>/.exec(match[3]) : null;
    const file = location ? xmlAttr(location[1], 'file') : xmlAttr(attrs, 'file0');
    const line = location ? xmlAttr(location[1], 'line') : undefined;
    const cwe = xmlAttr(attrs, 'cwe');
    const mapped: FindingSeverity = severity === 'error' ? 'MEDIUM' : severity === 'warning' || severity === 'performance' || severity === 'portability' ? 'LOW' : 'INFO';
    const category: FindingCategory = severity === 'performance' ? 'PERFORMANCE' : severity === 'style' ? 'STYLE' : 'BUG';
    out.push(result(file, line, id, mapped, category, `${xmlAttr(attrs, 'msg') ?? id}${cwe ? ` (CWE-${cwe})` : ''}`));
  }
  return compact(out);
}

// ---------- shell / containers / CI ----------

export function parseShellcheck(text: string): RawLinterResult[] {
  const doc = parseJson(text);
  const comments = isObject(doc) ? doc.comments : doc;
  return compact(asArray(comments).map(item => {
    if (!isObject(item)) return null;
    const code = int(item.code);
    const level = String(item.level ?? '');
    return result(item.file, item.line, code !== undefined ? `SC${code}` : undefined,
      level === 'error' ? 'MEDIUM' : level === 'warning' ? 'LOW' : 'INFO', level === 'style' ? 'STYLE' : 'BUG', item.message);
  }));
}

const HADOLINT_SECURITY = new Set(['DL3002', 'DL3004', 'DL3026', 'DL4001']);
export function parseHadolint(text: string): RawLinterResult[] {
  if (!text.trim()) return [];
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const code = str(item.code) ?? '';
    const security = HADOLINT_SECURITY.has(code);
    const level = String(item.level ?? '');
    return result(item.file, item.line, code, security ? 'MEDIUM' : level === 'error' ? 'MEDIUM' : level === 'warning' ? 'LOW' : 'INFO',
      security ? 'SECURITY' : level === 'style' ? 'STYLE' : 'BUG', item.message);
  }));
}

export function parseActionlint(text: string): RawLinterResult[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed === 'null') return [];
  return compact(asArray(parseJson(trimmed)).map(item => {
    if (!isObject(item)) return null;
    const kind = str(item.kind) ?? 'actionlint';
    return result(item.filepath, item.line, kind, kind === 'expression' || kind === 'credentials' ? 'MEDIUM' : 'LOW',
      kind === 'credentials' || kind === 'permissions' ? 'SECURITY' : 'BUG', item.message);
  }));
}

/** yamllint -f parsable: `path:line:col: [level] message (rule)`. */
export function parseYamllint(text: string): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^(.+?):(\d+):(\d+): \[(error|warning)\] (.*?)(?: \(([\w-]+)\))?$/.exec(line.trim());
    if (!match) continue;
    const rule = match[6] ?? 'syntax';
    out.push(result(match[1], match[2], rule, rule === 'syntax' || match[4] === 'error' ? (rule === 'syntax' ? 'MEDIUM' : 'LOW') : 'INFO',
      rule === 'syntax' || rule === 'key-duplicates' ? 'BUG' : 'STYLE', match[5]));
    if (out.length >= MAX_RAW_RESULTS) break;
  }
  if (!out.length && text.trim()) throw new UnparsableOutputError();
  return compact(out);
}

export function parseMarkdownlint(text: string): RawLinterResult[] {
  if (!text.trim()) return [];
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const names = Array.isArray(item.ruleNames) ? item.ruleNames.map(String) : [];
    const detail = str(item.errorDetail);
    return result(item.fileName, item.lineNumber, names.join('/') || undefined, 'INFO', 'STYLE',
      `${cleanMessage(item.ruleDescription)}${detail ? ` (${cleanMessage(detail, 120)})` : ''}`);
  }));
}

// ---------- SQL / schemas / IaC ----------

export function parseSqlfluff(text: string): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  for (const file of asArray(parseJson(text))) {
    if (!isObject(file) || !Array.isArray(file.violations)) throw new UnparsableOutputError();
    for (const violation of file.violations) {
      if (!isObject(violation)) continue;
      const code = str(violation.code) ?? '';
      // Parse/templating failures are dialect mismatches, not defects.
      if (code === 'PRS' || code === 'TMP') continue;
      const layout = code.startsWith('LT') || code.startsWith('CP') || code.startsWith('CV') || code.startsWith('AL');
      out.push(result(file.filepath, violation.start_line_no ?? violation.line_no, code, layout || violation.warning === true ? 'INFO' : 'LOW',
        layout ? 'STYLE' : 'MAINTAINABILITY', violation.description));
    }
  }
  return compact(out);
}

export function parseSquawk(text: string): RawLinterResult[] {
  if (!text.trim()) return [];
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const notes = Array.isArray(item.messages)
      ? item.messages.flatMap(m => isObject(m) ? Object.values(m).filter((v): v is string => typeof v === 'string') : [])
      : [];
    const message = str(item.message) ?? notes[0] ?? str(item.rule_name);
    const help = str(item.help) ?? notes[1];
    // Squawk reports 0-based lines in 1.x and 1-based in 2.x; both point into the statement.
    const line = int(item.line);
    return result(item.file, line === 0 ? 1 : line, item.rule_name, String(item.level).toLowerCase() === 'error' ? 'MEDIUM' : 'LOW', 'BUG',
      `${cleanMessage(message)}${help ? ` ${cleanMessage(help, 150)}` : ''}`);
  }));
}

export function parseBuf(text: string): RawLinterResult[] {
  return compact(parseJsonLines(text).map(item => {
    if (!isObject(item)) return null;
    const type = str(item.type);
    return result(item.path, item.start_line, type, type === 'COMPILE' ? 'MEDIUM' : 'INFO', type === 'COMPILE' ? 'BUG' : 'STYLE', item.message);
  }));
}

/** `prisma validate` text output: `error: <message>\n  -->  schema.prisma:12`. */
export function parsePrismaValidate(text: string): RawLinterResult[] {
  const out: Array<RawLinterResult | null> = [];
  const pattern = /^error: (.+)\r?\n\s*-->\s+(.+?):(\d+)/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) && out.length < MAX_RAW_RESULTS) {
    // A missing DATABASE_URL in the isolated scan is an environment fact, not a schema defect.
    if (/Environment variable not found/i.test(match[1])) continue;
    out.push(result(match[2], match[3], 'P1012', 'MEDIUM', 'BUG', match[1]));
  }
  if (!out.length && /Error:/i.test(text) && !/Environment variable not found/i.test(text)) throw new UnparsableOutputError();
  return compact(out);
}

export const parseTflintSarif = (text: string) => parseSarif(text, {
  kind: 'QUALITY', severity: (_rule, level) => level === 'error' ? 'MEDIUM' : level === 'warning' ? 'LOW' : 'INFO',
});

export function parseCfnLint(text: string): RawLinterResult[] {
  if (!text.trim()) return [];
  return compact(asArray(parseJson(text)).map(item => {
    if (!isObject(item)) return null;
    const rule = isObject(item.Rule) ? item.Rule : undefined;
    const location = isObject(item.Location) && isObject(item.Location.Start) ? item.Location.Start : undefined;
    const level = String(item.Level ?? '').toLowerCase();
    const id = str(rule?.Id);
    return result(item.Filename, location?.LineNumber, id, level === 'error' ? 'MEDIUM' : level === 'warning' ? 'LOW' : 'INFO',
      id?.startsWith('W1') || id?.startsWith('E1') ? 'BUG' : 'CORRECTNESS', item.Message);
  }));
}

export function parseTypos(text: string): RawLinterResult[] {
  return compact(parseJsonLines(text).map(item => {
    if (!isObject(item) || item.type !== 'typo') return null;
    const corrections = Array.isArray(item.corrections) ? item.corrections.filter((c): c is string => typeof c === 'string') : [];
    return result(item.path, item.line_num, 'typo', 'INFO', 'STYLE',
      `"${cleanMessage(item.typo, 60)}" looks like a typo${corrections.length ? `; did you mean "${cleanMessage(corrections.slice(0, 3).join('", "'), 120)}"?` : '.'}`);
  }));
}

export { qualityLevel, securityLevel };
