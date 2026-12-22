'use strict';

// Deterministic rule checks: a declarative .pullpilot/checks.yml run over changed files with no AI call.
// Matchers: require-near, forbid, require-in-file, pair-with-test. TS/JS use the TypeScript AST; other files use regex.
const fs = require('node:fs');
const path = require('node:path');
const picomatch = require('picomatch');
const YAML = require('yaml');
const git = require('./git.cjs');
const scan = require('./scan.cjs');

const CHECKS_FILES = ['.pullpilot/checks.yml', '.pullpilot/checks.yaml'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const RANK = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, INFO: 0 };
const KINDS = ['require-near', 'forbid', 'require-in-file', 'pair-with-test'];
const SOURCE = 'rule-check';
const MAX_FILE_BYTES = 1024 * 1024;
const JS_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const DEFAULT_TEST_TEMPLATES = ['{dir}/{name}.{test,spec}.*', '{dir}/__tests__/{name}.*', '__tests__/**/{name}.*', 'test/**/{name}.*', 'tests/**/{name}.*',
  '**/__tests__/**/{name}.{test,spec}.*'];
const TEST_FILE = picomatch(['**/*.{test,spec}.*', '**/__tests__/**', 'test/**', 'tests/**', '**/test/**', '**/tests/**'], { dot: true });

class ChecksError extends Error {}

const globs = value => (Array.isArray(value) ? value : [value]);
const fail = (id, message) => { throw new ChecksError(`checks.yml: check "${id}": ${message}`); };

function regex(id, source, flags = '') {
  try { return new RegExp(source, flags); } catch (error) { return fail(id, `invalid regular expression ${JSON.stringify(source)} (${error.message})`); }
}
const stringList = (id, name, value) => {
  const list = globs(value);
  if (!list.length || list.some(item => typeof item !== 'string' || !item)) fail(id, `${name} must be a non-empty string or list of strings`);
  return list;
};

/** Validates one check and returns it with defaults and compiled matchers; unknown keys are refused. */
function normalizeCheck(raw, index, seen) {
  const label = typeof raw?.id === 'string' && raw.id ? raw.id : `#${index + 1}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(label, 'must be a mapping');
  if (typeof raw.id !== 'string' || !/^[A-Za-z0-9][\w.-]*$/.test(raw.id)) fail(label, 'id is required (letters, digits, - _ .)');
  if (seen.has(raw.id)) fail(label, 'duplicate id');
  seen.add(raw.id);
  const severity = String(raw.severity ?? 'MEDIUM').toUpperCase();
  if (!SEVERITIES.includes(severity)) fail(label, `severity must be one of ${SEVERITIES.join(', ').toLowerCase()}`);
  if (typeof raw.message !== 'string' || !raw.message.trim()) fail(label, 'message is required');
  const match = raw.match;
  if (!match || typeof match !== 'object' || !KINDS.includes(match.kind)) fail(label, `match.kind must be one of ${KINDS.join(', ')}`);
  const check = { id: raw.id, severity, message: raw.message.trim(), suggestion: typeof raw.suggestion === 'string' ? raw.suggestion : '',
    enabled: raw.enabled !== false, category: typeof raw.category === 'string' ? raw.category.toUpperCase() : 'MAINTAINABILITY',
    files: raw.files === undefined ? ['**/*'] : stringList(label, 'files', raw.files),
    exclude: raw.exclude === undefined ? [] : stringList(label, 'exclude', raw.exclude), match: { kind: match.kind } };
  const m = check.match;
  const scope = match.scope ?? (m.kind === 'require-near' || m.kind === 'forbid' ? 'changed-lines' : 'file');
  if (!['changed-lines', 'file'].includes(scope)) fail(label, 'match.scope must be changed-lines or file');
  m.scope = scope;
  if (match.unless !== undefined) m.unless = regex(label, match.unless);
  if (m.kind === 'require-near') {
    if (match.call === undefined && match.pattern === undefined) fail(label, 'require-near needs match.call (callee names, TS/JS) or match.pattern (regex)');
    if (match.require === undefined) fail(label, 'require-near needs match.require');
    if (match.call !== undefined) m.call = stringList(label, 'match.call', match.call).map(callPattern);
    if (match.pattern !== undefined) m.pattern = regex(label, match.pattern);
    m.arg = Number.isInteger(match.arg) && match.arg >= 0 ? match.arg : 0;
    if (match.within !== undefined && typeof match.within !== 'string') fail(label, 'match.within must be a property name');
    m.within = match.within;
    m.window = Number.isInteger(match.window) && match.window >= 0 ? match.window : 3;
    const req = match.require;
    if (typeof req === 'string') m.require = { regex: regex(label, req) };
    else if (req && typeof req === 'object' && typeof req.property === 'string') m.require = { property: req.property, value: req.value === undefined ? undefined : String(req.value) };
    else fail(label, 'match.require must be a regex string or { property, value }');
  } else if (m.kind === 'forbid') {
    if ((match.pattern === undefined) === (match.new === undefined && match.call === undefined)) fail(label, 'forbid needs exactly one of match.pattern (regex) or match.new / match.call (TS/JS)');
    if (match.pattern !== undefined) m.pattern = regex(label, match.pattern, typeof match.flags === 'string' ? match.flags : '');
    if (match.new !== undefined) m.new = stringList(label, 'match.new', match.new);
    if (match.call !== undefined) m.call = stringList(label, 'match.call', match.call).map(callPattern);
    if (match.args !== undefined) { if (!Number.isInteger(match.args) || match.args < 0) fail(label, 'match.args must be a whole number'); m.args = match.args; }
  } else if (m.kind === 'require-in-file') {
    m.patterns = stringList(label, 'match.pattern', match.pattern).map(p => regex(label, p, 'm'));
    m.mode = match.mode ?? 'all';
    if (!['all', 'any'].includes(m.mode)) fail(label, 'match.mode must be all or any');
  } else {
    m.tests = match.tests === undefined ? DEFAULT_TEST_TEMPLATES : stringList(label, 'match.tests', match.tests);
    m.need = match.need ?? 'exists';
    if (!['exists', 'changed'].includes(m.need)) fail(label, 'match.need must be exists or changed');
  }
  return check;
}

/** Converts a callee pattern such as "*.user.findMany" to an anchored regex; * matches one name part, ** several. */
function callPattern(text) {
  const body = text.replace(/\s+/g, '').split(/(\*\*|\*)/).map(part => part === '**' ? '[\\w$.]+' : part === '*' ? '[\\w$]+' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('');
  return new RegExp(`^${body}$`);
}

function parseChecks(text, file = CHECKS_FILES[0]) {
  let doc;
  try { doc = YAML.parse(text); } catch (error) { throw new ChecksError(`${file} is not valid YAML: ${error.message}`); }
  if (doc === null || doc === undefined) return { file, checks: [] };
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new ChecksError(`${file}: expected a mapping with a "checks" list`);
  if (doc.version !== undefined && doc.version !== 1) throw new ChecksError(`${file}: unsupported version ${doc.version} (this CLI reads version 1)`);
  if (doc.checks !== undefined && !Array.isArray(doc.checks)) throw new ChecksError(`${file}: "checks" must be a list`);
  const seen = new Set();
  return { file, checks: (doc.checks ?? []).map((raw, index) => normalizeCheck(raw, index, seen)) };
}

/** Reads the checks file from the working tree: an explicit path, or the first default that exists. Null when absent. */
function loadChecks(root, explicit) {
  const candidates = explicit ? [explicit] : CHECKS_FILES;
  for (const candidate of candidates) {
    const absolute = path.resolve(root, candidate);
    if (!fs.existsSync(absolute)) continue;
    return parseChecks(fs.readFileSync(absolute, 'utf8'), path.relative(root, absolute).split(path.sep).join('/') || candidate);
  }
  if (explicit) throw new ChecksError(`Checks file not found: ${explicit}`);
  return null;
}

/** Splits a unified diff into per-file info: added line numbers and whether the file is new or deleted. */
function parseDiff(diff) {
  const files = new Map();
  let current = null, line = 0;
  for (const row of diff.split('\n')) {
    if (row.startsWith('diff --git ')) { current = null; continue; }
    if (row.startsWith('+++ ')) {
      const name = row.slice(4).trim();
      current = name === '/dev/null' ? null : { path: name.replace(/^b\//, '').replace(/^"|"$/g, ''), added: new Set(), deleted: false };
      if (current) files.set(current.path, current);
      continue;
    }
    if (row.startsWith('--- ') && !current) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) { line = Number(hunk[1]); continue; }
    if (!current || !line) continue;
    if (row.startsWith('+')) current.added.add(line++);
    else if (!row.startsWith('-') && !row.startsWith('\\')) line++;
  }
  return files;
}

/** Chooses the diff, a file reader and a file lister for --staged, --all, or the usual commit/range/workspace targets. */
function collectTarget(root, options = {}, precollected) {
  if (options.all) {
    return { mode: 'all', diff: '', read: async rel => scan.readSource(root, rel, { ...scan.LIMITS, maxFileBytes: MAX_FILE_BYTES }).content ?? null,
      list: () => git.git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean) };
  }
  if (options.staged) {
    return { mode: 'staged', diff: git.git(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color'], root),
      read: async rel => { try { return git.git(['show', `:${rel}`], root); } catch { return null; } },
      list: () => git.git(['ls-files', '-z'], root).split('\0').filter(Boolean) };
  }
  const collected = precollected ?? git.collectDiff(root, options);
  const revision = collected.mode === 'commit' ? collected.commit : collected.mode === 'range' ? collected.to : null;
  return { mode: collected.mode, collected, diff: collected.diff,
    read: async rel => {
      if (!revision) return scan.readSource(root, rel, { ...scan.LIMITS, maxFileBytes: MAX_FILE_BYTES }).content ?? null;
      try { return git.git(['show', `${revision}:${rel}`], root); } catch { return null; }
    },
    list: () => revision ? git.git(['ls-tree', '-r', '--name-only', '-z', revision], root).split('\0').filter(Boolean)
      : git.git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean) };
}

const lineOf = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
const compact = text => text.replace(/\s+/g, '').replace(/\?\./g, '.').replace(/!/g, '');
const isComment = text => /^\s*(?:\/\/|#|\*|\/\*|--)/.test(text);

function ignoredHere(lines, lineNumber, id) {
  for (const text of [lines[lineNumber - 1], lines[lineNumber - 2]]) {
    const hit = text && /pullpilot-ignore(?:\s+([\w.,\s-]+))?/.exec(text);
    if (hit && (!hit[1] || !hit[1].trim() || hit[1].split(/[\s,]+/).includes(id))) return true;
  }
  return false;
}

function propertyName(node, ts) {
  const name = node.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) ? name.text : null;
}

/** Looks for a property (and optional literal value) anywhere inside a node; "unknown" when a spread or non-literal hides it. */
function findProperty(node, requirement, ts, sf) {
  let found = false, opaque = false;
  const visit = child => {
    if (found) return;
    if ((ts.isPropertyAssignment(child) || ts.isShorthandPropertyAssignment(child)) && propertyName(child, ts) === requirement.property) {
      const value = ts.isPropertyAssignment(child) ? compact(child.initializer.getText(sf)) : undefined;
      if (requirement.value === undefined || value === compact(requirement.value)) { found = true; return; }
    }
    if (ts.isSpreadAssignment(child)) opaque = true;
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found ? 'found' : opaque ? 'unknown' : 'missing';
}

function astChecks(ts, check, text, file) {
  const kind = /\.tsx$|\.jsx$/i.test(file) ? (/\.tsx$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.JSX) : /\.[cm]?ts$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const m = check.match, hits = [];
  const add = (node, reason) => hits.push({ line: lineOf(sf, node.getStart(sf)), endLine: lineOf(sf, node.getEnd()), reason });
  const skipped = node => m.unless && m.unless.test(node.getText(sf));
  const visit = node => {
    if (m.kind === 'require-near' && m.call && ts.isCallExpression(node)) {
      const callee = compact(node.expression.getText(sf));
      if (m.call.some(re => re.test(callee)) && !skipped(node)) {
        const arg = node.arguments[m.arg];
        let scope = arg, state;
        if (m.within && arg && ts.isObjectLiteralExpression(arg)) {
          const prop = arg.properties.find(p => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && propertyName(p, ts) === m.within);
          scope = prop && ts.isPropertyAssignment(prop) ? prop.initializer : prop;
          if (!prop) state = arg.properties.some(p => ts.isSpreadAssignment(p)) ? 'unknown' : 'missing';
        } else if (m.within && arg) state = 'unknown';
        else if (m.within && !arg) state = 'missing';
        if (!state && !arg) state = 'missing';
        if (!state) {
          if (m.require.regex) state = m.require.regex.test(scope.getText(sf)) ? 'found' : 'missing';
          else if (scope && (ts.isObjectLiteralExpression(scope) || ts.isArrayLiteralExpression(scope) || ts.isPropertyAssignment(scope))) state = findProperty(scope, m.require, ts, sf);
          else state = 'unknown';
        }
        if (state === 'missing') add(node, callee);
      }
    }
    if (m.kind === 'forbid') {
      if (m.new && ts.isNewExpression(node) && m.new.includes(compact(node.expression.getText(sf))) && (m.args === undefined || (node.arguments?.length ?? 0) === m.args) && !skipped(node)) add(node, node.expression.getText(sf));
      if (m.call && ts.isCallExpression(node) && m.call.some(re => re.test(compact(node.expression.getText(sf)))) && (m.args === undefined || node.arguments.length === m.args) && !skipped(node)) add(node, node.expression.getText(sf));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function regexChecks(check, text) {
  const m = check.match, lines = text.split('\n'), hits = [];
  const re = m.pattern;
  const test = value => { re.lastIndex = 0; return re.test(value); };
  lines.forEach((row, index) => {
    if (isComment(row) || !test(row)) return;
    if (m.unless && m.unless.test(row)) return;
    if (m.kind === 'forbid') { hits.push({ line: index + 1, endLine: index + 1 }); return; }
    const near = lines.slice(index, index + 1 + m.window).join('\n');
    const ok = m.require.regex ? m.require.regex.test(near) : new RegExp(`\\b${m.require.property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b\\s*[:=]\\s*${m.require.value === undefined ? '' : m.require.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(near);
    if (!ok) hits.push({ line: index + 1, endLine: index + 1 + m.window });
  });
  return hits;
}

const escapeGlob = value => value.replace(/[\\[\](){}!+@*?]/g, '\\$&');

function finding(check, file, line, reason) {
  return { filePath: file, lineNumber: line, agentType: check.category, priority: check.severity, issue: `[${check.id}] ${check.message}`,
    suggestion: check.suggestion, source: SOURCE, sources: [SOURCE], ruleKeys: [check.id], ...(reason ? { match: reason } : {}) };
}

/**
 * Runs every enabled check. `files` is Map(path -> { added:Set|null, deleted }); null `added` means every line counts.
 * Returns { findings, summary } and never calls a model.
 */
async function runChecks({ checks, files, read, list }) {
  const findings = [];
  const skipped = [];
  const changed = [...files.values()].filter(f => !f.deleted);
  const changedPaths = new Set(changed.map(f => f.path));
  let repoFiles = null;
  const repoList = () => repoFiles ??= list();
  let ts = null;
  const cache = new Map();
  const content = async rel => {
    if (!cache.has(rel)) {
      const text = await read(rel);
      cache.set(rel, text === null || text === undefined || text.length > MAX_FILE_BYTES || text.includes('\0') ? null : text);
    }
    return cache.get(rel);
  };
  const active = checks.filter(c => c.enabled);
  for (const check of active) {
    const include = picomatch(check.files, { dot: true }), exclude = check.exclude.length ? picomatch(check.exclude, { dot: true }) : () => false;
    const m = check.match;
    for (const file of changed) {
      if (!include(file.path) || exclude(file.path)) continue;
      if (m.kind === 'pair-with-test') {
        if (TEST_FILE(file.path)) continue;
        const { dir, name } = { dir: path.posix.dirname(file.path) === '.' ? '' : path.posix.dirname(file.path), name: path.posix.basename(file.path).replace(/\.[^.]+$/, '') };
        const matchers = m.tests.map(template => picomatch(template.replace(/\{dir\}\//g, dir ? escapeGlob(dir) + '/' : '').replace('{dir}', escapeGlob(dir)).replace(/\{name\}/g, escapeGlob(name)), { dot: true }));
        const pool = m.need === 'changed' ? [...changedPaths] : [...new Set([...repoList(), ...changedPaths])];
        if (!pool.some(candidate => candidate !== file.path && TEST_FILE(candidate) && matchers.some(match => match(candidate)))) {
          findings.push(finding(check, file.path, 1, undefined));
        }
        continue;
      }
      const text = await content(file.path);
      if (text === null) { skipped.push({ check: check.id, path: file.path }); continue; }
      const lines = text.split('\n');
      if (m.kind === 'require-in-file') {
        const matched = m.patterns.map(re => re.test(text));
        if (!(m.mode === 'any' ? matched.some(Boolean) : matched.every(Boolean)) && !(m.unless && m.unless.test(text))) findings.push(finding(check, file.path, 1));
        continue;
      }
      let hits;
      if (m.call || m.new) {
        if (!JS_EXT.test(file.path)) continue;
        ts ??= require('typescript');
        hits = astChecks(ts, check, text, file.path);
      } else hits = regexChecks(check, text);
      for (const hit of hits) {
        const touched = m.scope === 'file' || !file.added || [...Array(hit.endLine - hit.line + 1).keys()].some(offset => file.added.has(hit.line + offset));
        if (!touched || ignoredHere(lines, hit.line, check.id)) continue;
        findings.push(finding(check, file.path, hit.line, hit.reason));
      }
    }
  }
  findings.sort((a, b) => RANK[b.priority] - RANK[a.priority] || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber || a.ruleKeys[0].localeCompare(b.ruleKeys[0]));
  return { findings, summary: { checksRun: active.length, checksDisabled: checks.length - active.length, filesChecked: changed.length, violations: findings.length, skipped } };
}

/** Runs the checks file (if any) over a collected target. `exclude` lists paths the review ignores. */
async function checkTarget({ root, options = {}, checksFile, target, exclude = [] }) {
  const loaded = loadChecks(root, checksFile);
  if (!loaded) return null;
  const t = target ?? collectTarget(root, options);
  let files;
  if (t.mode === 'all') files = new Map(t.list().sort().map(p => [p, { path: p, added: null, deleted: false }]));
  else files = parseDiff(t.diff);
  for (const skip of exclude) files.delete(skip);
  const result = await runChecks({ checks: loaded.checks, files, read: t.read, list: t.list });
  return { file: loaded.file, mode: t.mode, ...result };
}

const atLeast = (findings, level) => findings.filter(f => RANK[f.priority] >= RANK[level]);

/** Adds rule-check findings to a review result, keeping the severity ordering the review uses. */
function mergeIntoResult(result, outcome) {
  if (!outcome) return result;
  result.findings = [...result.findings, ...outcome.findings].sort((a, b) => (RANK[b.priority] ?? 0) - (RANK[a.priority] ?? 0)
    || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber);
  result.ruleChecks = { file: outcome.file, ...outcome.summary };
  return result;
}

const flat = text => String(text ?? '').replace(/\s+/g, ' ').trim();

function formatText(outcome, failOn) {
  if (!outcome) return 'No checks file found (.pullpilot/checks.yml). Nothing to check.\n';
  const s = outcome.summary, lines = [`Pull Pilot rule checks · ${outcome.mode} · ${outcome.file}`, ''];
  for (const f of outcome.findings) lines.push(`[${f.priority}] ${f.filePath}:${f.lineNumber} · rule-check ${f.ruleKeys[0]}`, `  ${flat(f.issue)}`, ...(f.suggestion ? [`  Suggestion: ${flat(f.suggestion)}`] : []), '');
  lines.push(`${s.violations} violation${s.violations === 1 ? '' : 's'} from ${s.checksRun} check${s.checksRun === 1 ? '' : 's'} over ${s.filesChecked} file${s.filesChecked === 1 ? '' : 's'}.`
    + (s.checksDisabled ? ` ${s.checksDisabled} disabled.` : '') + (s.skipped.length ? ` ${s.skipped.length} file read(s) skipped (binary, missing or over 1 MB).` : ''));
  if (failOn) lines.push(atLeast(outcome.findings, failOn).length ? `Failing: ${atLeast(outcome.findings, failOn).length} at or above ${failOn.toLowerCase()}.` : `Passing: nothing at or above ${failOn.toLowerCase()}.`);
  return lines.join('\n') + '\n';
}

function formatJson(outcome, failOn) {
  return JSON.stringify({ schemaVersion: 1, mode: 'rule-checks', ...(outcome ?? { file: null, findings: [], summary: null }), failOn: failOn ?? null }, null, 2) + '\n';
}

/** Review/plan text for the agent: findings are already computed, so it should report them rather than rediscover them. */
function planSection(findings) {
  if (!findings.length) return '';
  return ['PRE-COMPUTED RULE-CHECK FINDINGS (deterministic, from .pullpilot/checks.yml, no model involved).',
    'Include these in your report as they are. Do not spend time rediscovering them; spend it on what the checks cannot see.',
    ...findings.map(f => `- [${f.priority}] ${f.filePath}:${f.lineNumber} (${f.ruleKeys[0]}) ${flat(f.issue)}`), ''].join('\n');
}

/** Attaches outcome to a delegate review plan: top-level summary, per-group findings, and the group's rules text. */
function attachToPlan(payload, outcome) {
  if (!outcome) return payload;
  payload.ruleChecks = { file: outcome.file, ...outcome.summary, findings: outcome.findings };
  const within = paths => outcome.findings.filter(f => paths.includes(f.filePath));
  for (const group of payload.groups ?? []) group.ruleCheckFindings = within(group.paths).length;
  if (payload.group) {
    payload.group.ruleCheckFindings = within(payload.group.paths);
    const section = planSection(payload.group.ruleCheckFindings);
    if (section) payload.rules = `${payload.rules}\n\n${section}`;
  }
  return payload;
}

/** One line for the human plan text. */
function planLine(payload) {
  const c = payload.ruleChecks;
  return c ? `Rule checks: ${c.violations} violation${c.violations === 1 ? '' : 's'} found by ${c.checksRun} deterministic check${c.checksRun === 1 ? '' : 's'} (${c.file}); each group below lists its own. Read them with --group.\n` : '';
}

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Turns bullet rules from a CLAUDE.md-style file into a draft checks.yml. Every draft check is disabled until finished by hand. */
function importRules(markdown, source = 'rules.md') {
  const bullets = [];
  for (const row of markdown.split('\n')) {
    const hit = /^\s{0,6}(?:[-*+]|\d+[.)])\s+(.*\S)\s*$/.exec(row);
    if (hit) bullets.push(hit[1].replace(/\*\*/g, ''));
  }
  const drafts = [], unmatched = [], used = new Set();
  const idFor = text => {
    let base = text.toLowerCase().replace(/`[^`]*`/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 5).join('-') || 'rule';
    for (let n = 2; used.has(base); n++) base = base.replace(/-\d+$/, '') + '-' + n;
    used.add(base); return base;
  };
  for (const bullet of bullets) {
    const ticks = [...bullet.matchAll(/`([^`]+)`/g)].map(x => x[1]);
    const base = { id: idFor(bullet), severity: 'high', enabled: false, message: bullet.length > 160 ? bullet.slice(0, 157) + '...' : bullet, files: ['TODO/**/*.ts'] };
    let draft = null;
    const prohibition = /\b(?:never|don'?t|do not|must not|should not|avoid|no)\b[^`]*`([^`]+)`/i.exec(bullet);
    const everyQuery = /\b(?:every|each|all)\b[^`]*\b(?:quer(?:y|ies)|calls?|requests?)\b[^`]*\b(?:includ\w*|has|have|with|contains?|filter\w*)\b[^`]*`([^`]+)`/i.exec(bullet);
    const needsTest = /\b(?:every|each|new|all)\b.*\b(?:tests?|specs?)\b|\b(?:needs?|must have|requires?|ships? with)\b.*\btests?\b/i.test(bullet);
    const inFile = /\b(?:every|each|all)\b[^`]*\b(?:routes?|files?|controllers?|handlers?|endpoints?)\b[^`]*\b(?:must|should|needs?|uses?|includes?|have|has|calls?)\b[^`]*`([^`]+)`/i.exec(bullet);
    if (everyQuery && ticks.length) {
      const [requirement] = ticks.slice(-1), prop = /^(\w+)\s*:\s*(.+)$/.exec(requirement);
      draft = { ...base, match: { kind: 'require-near', call: ['TODO.model.findMany', 'TODO.model.findFirst'], within: 'where', require: prop ? { property: prop[1], value: prop[2] } : escapeRegex(requirement) } };
    } else if (inFile) {
      draft = { ...base, files: ['TODO/routes/**/*.ts'], match: { kind: 'require-in-file', pattern: escapeRegex(inFile[1]) } };
    } else if (prohibition) {
      draft = { ...base, match: { kind: 'forbid', pattern: escapeRegex(prohibition[1]) } };
    } else if (needsTest) {
      draft = { ...base, files: ['src/**/*.ts'], exclude: ['**/*.test.ts'], match: { kind: 'pair-with-test', need: 'exists' } };
    }
    if (draft) drafts.push(draft); else unmatched.push(bullet);
  }
  const header = [`# Draft checks generated from ${source} by "pullpilot checks import". No model was used.`,
    '# Every check is disabled (enabled: false). For each one: fix the TODO values, set enabled: true, then run "pullpilot check --all".',
    '# Reference: docs/rule-checks.md', ''].join('\n');
  const body = YAML.stringify({ version: 1, checks: drafts }, { lineWidth: 0 });
  const tail = unmatched.length ? ['', '# Bullets that did not match a checkable pattern (leave to the AI review or write a check by hand):',
    ...unmatched.map(text => `# - ${flat(text).slice(0, 200)}`), ''].join('\n') : '';
  return { text: header + body + tail, drafted: drafts.length, unmatched: unmatched.length, bullets: bullets.length };
}

module.exports = { ChecksError, CHECKS_FILES, SEVERITIES, SOURCE, parseChecks, loadChecks, parseDiff, collectTarget, runChecks, checkTarget,
  atLeast, mergeIntoResult, formatText, formatJson, planSection, attachToPlan, planLine, importRules };
