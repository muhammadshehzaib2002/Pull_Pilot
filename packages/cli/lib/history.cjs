'use strict';

// Repo-local learning: dismissed findings, owner decisions and bug history.
// Deterministic, size-capped, and never touches the network or a model.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const git = require('./git.cjs');

class HistoryError extends Error {}

const DIR = '.pullpilot';
const DISMISSED_FILE = 'dismissed.json';
const ACCEPTED_FILE = 'accepted.json';
const SETTINGS_FILE = 'history.json';
const LIMITS = { maxEntries: 1000, maxFileBytes: 512 * 1024, maxReason: 500, maxText: 500, maxIssue: 200,
  maxCommits: 500, maxBugListBytes: 512 * 1024, maxBugEntries: 500, maxAreas: 8, maxBlockChars: 6000 };
const BUG_LIST_CANDIDATES = ['docs/UNRESOLVED_BUGS.md', 'UNRESOLVED_BUGS.md', 'docs/BUGS.md', 'BUGS.md'];
const FIX_WORDS = /\b(fix(?:e[sd])?|bugs?|bugfix|revert(?:s|ed)?|hotfix|regression|patch(?:es|ed)?)\b/i;
const NOISE_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|.*\.lock|.*\.md|.*\.snap)$/i;

const enabled = (env = process.env) => !/^(off|false|0)$/i.test(env.PULLPILOT_HISTORY_LEARNING || '');
const sha = value => createHash('sha256').update(value).digest('hex');
const oneLine = text => String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (text, max) => { const t = oneLine(text); return t.length > max ? t.slice(0, max - 1) + '…' : t; };

/** Repo-relative forward-slash path; anything outside the repository is refused. */
function normalizePath(value) {
  const p = String(value ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+/g, '/');
  if (!p || path.posix.isAbsolute(p) || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) throw new HistoryError(`Not a path inside the repository: ${value}`);
  return p;
}

/** Collapses what changes on a harmless edit: spacing, literals, numbers, case. */
function normalizeShape(line) {
  return String(line ?? '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '$1$1').replace(/\/\/.*$|#.*$/, '')
    .replace(/\b\d+(?:\.\d+)?\b/g, '0').replace(/\s+/g, '').toLowerCase();
}

/** Hash of the anchor line (or the next lines when it is blank/tiny), so moving the code keeps the id. */
function shapeOf(content, lineNumber, issue) {
  if (typeof content === 'string' && Number.isInteger(lineNumber) && lineNumber > 0) {
    const lines = content.split('\n');
    let shape = '';
    for (let i = lineNumber - 1; i < Math.min(lines.length, lineNumber + 2) && shape.length < 12; i++) shape += normalizeShape(lines[i]);
    if (shape) return 'c' + sha(shape).slice(0, 12);
  }
  const words = oneLine(issue).toLowerCase().replace(/[^a-z\s]/g, '').split(' ').filter(Boolean).slice(0, 12).join(' ');
  return 'i' + sha(words).slice(0, 12);
}

const categoryOf = value => oneLine(value || 'GENERAL').toUpperCase().slice(0, 40) || 'GENERAL';

/** Stable id from category + normalised path + code-shape; the line number is deliberately not part of it. */
function fingerprint({ category, filePath, content, lineNumber, issue }) {
  const cat = categoryOf(category), file = normalizePath(filePath), shape = shapeOf(content, lineNumber, issue);
  return { id: 'fp_' + sha(`${cat}\0${file}\0${shape}`).slice(0, 12), category: cat, path: file, shape };
}

function readJson(file, what) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { return null; }
  if (!stat.isFile()) throw new HistoryError(`${what} must be a regular file: ${file}`);
  if (stat.size > LIMITS.maxFileBytes) throw new HistoryError(`${what} is over ${LIMITS.maxFileBytes} bytes.`);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new HistoryError(`${what} is not valid JSON (${e.message}). Fix or delete ${file}.`); }
}

function writeJson(root, name, data) {
  const dir = path.join(root, DIR);
  if (fs.existsSync(dir) && !fs.lstatSync(dir).isDirectory()) throw new HistoryError(`${DIR} must be a directory.`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name), tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return file;
}

function loadList(root, name, key) {
  const data = readJson(path.join(root, DIR, name), `${DIR}/${name}`);
  if (data === null) return [];
  if (!data || data.version !== 1 || !Array.isArray(data[key])) throw new HistoryError(`${DIR}/${name} is not a version 1 file with a "${key}" list.`);
  return data[key].filter(e => e && typeof e.id === 'string').slice(0, LIMITS.maxEntries);
}
const sorted = list => [...list].sort((a, b) => a.id.localeCompare(b.id));

const loadDismissed = root => loadList(root, DISMISSED_FILE, 'dismissed');
const loadAccepted = root => loadList(root, ACCEPTED_FILE, 'accepted');

function addDismissal(root, { fp, reason, issue, now = new Date() }) {
  if (!oneLine(reason)) throw new HistoryError('A dismissal needs a reason: --reason "why this is not a problem".');
  const list = loadDismissed(root);
  if (list.some(e => e.id === fp.id)) throw new HistoryError(`${fp.id} is already dismissed.`);
  if (list.length >= LIMITS.maxEntries) throw new HistoryError(`Dismissal list is full (${LIMITS.maxEntries}). Restore or prune entries first.`);
  const entry = { id: fp.id, category: fp.category, path: fp.path, shape: fp.shape, reason: cut(reason, LIMITS.maxReason),
    ...(issue ? { issue: cut(issue, LIMITS.maxIssue) } : {}), dismissedAt: now.toISOString().slice(0, 10) };
  writeJson(root, DISMISSED_FILE, { version: 1, dismissed: sorted([...list, entry]) });
  return entry;
}

function restoreDismissal(root, id) {
  const list = loadDismissed(root), hit = list.find(e => e.id === id);
  if (!hit) throw new HistoryError(`No dismissed finding ${id}. Run: pullpilot findings list`);
  writeJson(root, DISMISSED_FILE, { version: 1, dismissed: sorted(list.filter(e => e.id !== id)) });
  return hit;
}

function addAccepted(root, { text, area, now = new Date() }) {
  const clean = cut(text, LIMITS.maxText);
  if (!clean) throw new HistoryError('Say what was decided: pullpilot findings accept "<decision>" [--area <glob>]');
  const list = loadAccepted(root);
  const id = 'ok_' + sha(`${clean}\0${area || ''}`).slice(0, 10);
  if (list.some(e => e.id === id)) throw new HistoryError(`${id} is already recorded.`);
  if (list.length >= LIMITS.maxEntries) throw new HistoryError(`Known-accepted list is full (${LIMITS.maxEntries}).`);
  const entry = { id, text: clean, ...(area ? { area: cut(area, 200) } : {}), addedAt: now.toISOString().slice(0, 10) };
  writeJson(root, ACCEPTED_FILE, { version: 1, accepted: sorted([...list, entry]) });
  return entry;
}

function removeAccepted(root, id) {
  const list = loadAccepted(root), hit = list.find(e => e.id === id);
  if (!hit) throw new HistoryError(`No known-accepted decision ${id}. Run: pullpilot findings list`);
  writeJson(root, ACCEPTED_FILE, { version: 1, accepted: sorted(list.filter(e => e.id !== id)) });
  return hit;
}

/** Last review's findings, kept inside .git so it is never committed; lets `dismiss <id>` find what to dismiss. */
function cacheFile(root) {
  try { return path.resolve(root, git.git(['rev-parse', '--git-path', 'pullpilot-last-findings.json'], root).trim()); } catch { return null; }
}
function saveLastFindings(root, findings) {
  const file = cacheFile(root);
  if (!file) return;
  try { fs.writeFileSync(file, JSON.stringify({ version: 1, findings: findings.slice(0, 500) })); } catch { /* cache is best effort */ }
}
function loadLastFindings(root) {
  const file = cacheFile(root);
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(d.findings) ? d.findings : []; } catch { return []; }
}

/**
 * Stamps every finding with its fingerprint and splits off dismissed ones.
 * `readFile(path)` returns the reviewed revision's content (or null).
 */
async function filterFindings({ root, result, readFile }) {
  const dismissed = new Map(loadDismissed(root).map(e => [e.id, e]));
  const cache = new Map();
  const contentOf = async file => { if (!cache.has(file)) cache.set(file, await readFile(file).catch(() => null)); return cache.get(file); };
  const stamp = async finding => {
    try {
      const fp = fingerprint({ category: finding.agentType, filePath: finding.filePath, content: await contentOf(finding.filePath), lineNumber: finding.lineNumber, issue: finding.issue });
      return { ...finding, fingerprint: fp.id };
    } catch { return finding; }
  };
  const keep = [], suppressed = [];
  for (const list of [result.findings, result.possible ?? []]) {
    const kept = [];
    for (const f of list) {
      const s = await stamp(f);
      if (s.fingerprint && dismissed.has(s.fingerprint)) suppressed.push({ id: s.fingerprint, filePath: s.filePath, reason: dismissed.get(s.fingerprint).reason });
      else kept.push(s);
    }
    keep.push(kept);
  }
  const seen = [...keep[0], ...keep[1]].filter(f => f.fingerprint).map(f => ({ id: f.fingerprint, filePath: f.filePath, lineNumber: f.lineNumber, category: f.agentType, issue: cut(f.issue, LIMITS.maxIssue) }));
  saveLastFindings(root, seen);
  return { ...result, findings: keep[0], possible: keep[1], ...(dismissed.size ? { suppressed: { count: suppressed.length, items: suppressed.slice(0, 50) } } : {}) };
}

function settings(root, env = process.env) {
  const file = readJson(path.join(root, DIR, SETTINGS_FILE), `${DIR}/${SETTINGS_FILE}`) || {};
  const bugList = env.PULLPILOT_BUG_LIST || file.bugList || null;
  const maxCommits = Number.isInteger(file.maxCommits) && file.maxCommits > 0 ? Math.min(file.maxCommits, 2000) : LIMITS.maxCommits;
  return { bugList, maxCommits };
}

/** Area of a file: its directory, two levels deep at most. */
function areaOf(file) {
  const dirs = file.split('/').slice(0, -1);
  return dirs.length ? dirs.slice(0, 2).join('/') : '.';
}

function addArea(areas, area) {
  if (!areas.has(area)) areas.set(area, { area, fixes: 0, listed: 0, subjects: [], titles: [] });
  return areas.get(area);
}

/** Fix-style commits from git history, counted per area. */
function mineCommits(root, max, areas) {
  const { readHistory } = require('./discovery.cjs');
  let fixes = 0, commits = 0;
  for (const commit of readHistory(root, max)) {
    commits++;
    if (!FIX_WORDS.test(commit.subject)) continue;
    const touched = [...new Set(commit.files.filter(f => !NOISE_FILE.test(f) && !/(^|\/)(__tests__|tests?)\//.test(f)).map(areaOf))].slice(0, 5);
    if (!touched.length) continue;
    fixes++;
    for (const area of touched) {
      const a = addArea(areas, area);
      a.fixes++;
      if (a.subjects.length < 3) a.subjects.push(cut(commit.subject, 90));
    }
  }
  return { commits, fixes };
}

/** Bug list: each markdown heading (or "- " item when there are none) is one entry; paths in its text map it to areas. */
function mineBugList(root, rel, tracked, areas) {
  let file;
  try {
    const resolved = fs.realpathSync(path.join(root, normalizePath(rel)));
    const base = fs.realpathSync(root);
    if (resolved !== base && !resolved.startsWith(base + path.sep)) throw new HistoryError('Bug list must stay inside the repository.');
    file = resolved;
  } catch (e) { if (e instanceof HistoryError) throw e; return { file: rel, entries: 0, missing: true }; }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > LIMITS.maxBugListBytes) throw new HistoryError(`Bug list ${rel} must be a markdown file under ${LIMITS.maxBugListBytes} bytes.`);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hasHeadings = lines.some(l => /^#{2,6}\s+\S/.test(l));
  const entries = [];
  for (const line of lines) {
    const heading = /^#{2,6}\s+(.+)/.exec(line), item = !hasHeadings && /^\s*(?:[-*]|\d+\.)\s+(.+)/.exec(line);
    if (heading || item) entries.push({ title: cut((heading || item)[1], 100), text: '' });
    else if (entries.length) entries[entries.length - 1].text += ' ' + line;
  }
  let used = 0;
  for (const entry of entries.slice(0, LIMITS.maxBugEntries)) {
    const mentioned = new Set((entry.title + ' ' + entry.text).match(/[\w@.+-]+(?:\/[\w@.+-]+)+/g) ?? []);
    const hits = new Set();
    for (const m of mentioned) {
      const clean = m.replace(/^\.?\//, '').replace(/[.,;:)]+$/, '');
      if (tracked.has(clean)) hits.add(areaOf(clean));
      else for (const t of tracked) if (t.startsWith(clean + '/')) { hits.add(areaOf(t)); break; }
    }
    if (!hits.size) continue;
    used++;
    for (const area of [...hits].slice(0, 3)) { const a = addArea(areas, area); a.listed++; if (a.titles.length < 2) a.titles.push(entry.title); }
  }
  return { file: rel, entries: Math.min(entries.length, LIMITS.maxBugEntries), mapped: used };
}

/** Recurring bug areas from fix commits and the optional bug list. Areas with a single past fix are not "recurring". */
function mineBugHistory(root, env = process.env) {
  const conf = settings(root, env);
  const areas = new Map();
  const commits = mineCommits(root, conf.maxCommits, areas);
  let list = null;
  const rel = conf.bugList || BUG_LIST_CANDIDATES.find(c => fs.existsSync(path.join(root, c)));
  if (rel) {
    const tracked = new Set(git.git(['ls-files', '-z'], root).split('\0').filter(Boolean));
    list = mineBugList(root, rel, tracked, areas);
  }
  const ranked = [...areas.values()].filter(a => a.fixes + a.listed >= 2)
    .sort((a, b) => (b.fixes + b.listed * 2) - (a.fixes + a.listed * 2) || a.area.localeCompare(b.area));
  return { commits, bugList: list, areas: ranked };
}

const inArea = (area, file) => area === '.' ? !file.includes('/') : file === area || file.startsWith(area + '/');

/** Text blocks for the reviewing agent; each is '' when empty. */
function learningBlocks({ root, paths = [], env = process.env }) {
  if (!enabled(env)) return { accepted: '', bitten: '', dismissed: '' };
  const relevant = area => !paths.length || paths.some(file => inArea(area, file));
  const accepted = loadAccepted(root).filter(e => !e.area || !paths.length || paths.some(f => globMatch(e.area, f)));
  const dismissed = loadDismissed(root).filter(e => !paths.length || paths.includes(e.path));
  const mined = mineBugHistory(root, env);
  const areas = mined.areas.filter(a => relevant(a.area)).slice(0, LIMITS.maxAreas);
  const clip = text => text.length > LIMITS.maxBlockChars ? text.slice(0, LIMITS.maxBlockChars) + '\n[truncated]' : text;
  return {
    accepted: accepted.length ? clip(['OWNER DECISIONS (known-accepted; the repository owner has decided these are intentional. Do NOT report them as findings):',
      ...accepted.map(e => `- ${e.text}${e.area ? ` (applies to ${e.area})` : ''}`)].join('\n')) : '',
    dismissed: dismissed.length ? clip(['ALREADY DISMISSED BY THE OWNER (do not raise again):',
      ...dismissed.slice(0, 50).map(e => `- ${e.path} [${e.category}]: ${e.issue || e.shape} — reason: ${e.reason}`)].join('\n')) : '',
    bitten: areas.length ? clip(['AREAS THAT HAVE BITTEN THIS REPOSITORY BEFORE (focus hints from its own fix history, not findings; look harder here and check for the same kind of mistake):',
      ...areas.map(a => `- ${a.area}/: ${[a.fixes ? `${a.fixes} past fix commit(s)` : '', a.listed ? `${a.listed} listed bug(s)` : ''].filter(Boolean).join(', ')}`
        + `${[...a.subjects, ...a.titles].length ? ` — e.g. ${[...a.titles, ...a.subjects].slice(0, 3).map(s => `"${s}"`).join('; ')}` : ''}`)].join('\n')) : '',
  };
}

function globMatch(glob, file) {
  const re = new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$');
  return re.test(file) || file.startsWith(glob.replace(/\/?\*\*?$/, '') + '/');
}

/** Single prompt string for the given paths. */
function learningText(args) {
  const b = learningBlocks(args);
  return [b.accepted, b.dismissed, b.bitten].filter(Boolean).join('\n\n');
}

/** Resolves a user reference to a fingerprint: a last-review id, or path:line with --category. */
async function resolveReference({ root, ref, category, readFile }) {
  if (/^fp_[0-9a-f]{12}$/.test(ref)) {
    const hit = loadLastFindings(root).find(f => f.id === ref);
    if (hit) return { fp: { id: hit.id, category: categoryOf(hit.category), path: hit.filePath, shape: '' }, issue: hit.issue };
    const known = loadDismissed(root).find(e => e.id === ref);
    if (known) return { fp: known, issue: known.issue };
    throw new HistoryError(`Unknown finding ${ref}. It must come from your last review; or use path:line with --category.`);
  }
  const m = /^(.+):(\d+)$/.exec(ref);
  if (!m) throw new HistoryError('Give a finding id (fp_…) from the last review, or <path>:<line> with --category.');
  const content = await readFile(normalizePath(m[1])).catch(() => null);
  if (typeof content !== 'string') throw new HistoryError(`Cannot read ${m[1]} in the working tree.`);
  return { fp: fingerprint({ category, filePath: m[1], content, lineNumber: Number(m[2]) }), issue: '' };
}

function formatSuppressed(suppressed) {
  if (!suppressed) return null;
  return `Dismissed earlier: ${suppressed.count} finding${suppressed.count === 1 ? '' : 's'} hidden (pullpilot findings list; restore with pullpilot findings restore <id>).`;
}

function formatHistory(mined) {
  const lines = [`Read ${mined.commits.commits} commits (${mined.commits.fixes} fix-style).` + (mined.bugList ? (mined.bugList.missing ? ` Bug list ${mined.bugList.file} not found.` : ` Bug list ${mined.bugList.file}: ${mined.bugList.entries} entries.`) : ' No bug list file found.')];
  if (!mined.areas.length) lines.push('No recurring bug areas found.');
  for (const a of mined.areas) lines.push(`- ${a.area}/  fixes: ${a.fixes}, listed bugs: ${a.listed}${[...a.titles, ...a.subjects].length ? `  e.g. ${[...a.titles, ...a.subjects].slice(0, 2).join(' | ')}` : ''}`);
  return lines.join('\n') + '\n';
}

module.exports = { HistoryError, LIMITS, enabled, normalizePath, normalizeShape, fingerprint, loadDismissed, loadAccepted, addDismissal, restoreDismissal,
  addAccepted, removeAccepted, filterFindings, loadLastFindings, mineBugHistory, learningBlocks, learningText, resolveReference, formatSuppressed, formatHistory, categoryOf };
