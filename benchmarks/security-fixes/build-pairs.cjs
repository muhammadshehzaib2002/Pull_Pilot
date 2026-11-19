'use strict';
// Stage B/C of the security-fix set. No model calls; downloads public Git objects only.
// For each advisory candidate (collect-osv.cjs) in a fixed hash order, with a per-language quota and one per repo:
//   1. fetch the fix commit and its single parent into a bare cache (depth 2, blobs up to 64 KiB, larger changed
//      files downloaded by pinned commit and checked against their Git blob id);
//   2. screen: 1-6 changed source files, 2-300 changed source lines, only tests and docs besides source;
//   3. build F', the parent plus the fix's SOURCE changes only (tests/docs withheld so they cannot reveal the bug);
//   4. freeze two cases with the AACR snapshot format:
//        <id>@bug   base F' -> head parent: the fix reversed, i.e. the vulnerability reintroduced;
//        <id>@fixed base parent -> head F': the fix applied, a control where no security warning is expected.
//   The answer key (the bug's head-side hunk lines, CWE and advisory summary) goes to dataset.json, never to a
//   review input. A case records whether the reintroduced code removes words such as "sanitize" or "CVE" (hint),
//   because such words make a reversed fix easier to spot than a real vulnerability-introducing change.
// Usage: node benchmarks/security-fixes/build-pairs.cjs --candidates c.jsonl [--store dir] [--per-language 8] [--max-attempts 400]
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { read, sha, writeJson, putObject, cliArgs, safeRepo, safePath, sensitive, sourceLanguage } = require('../pr-scale/common.cjs');
const { repositoryDirectory, git, snapshotFromGit } = require('../aacr/git-source.cjs');
const { runGitNetwork } = require('../aacr/git-network.cjs');

const SALT = 'security-fixes-v1';
const TEST = /(^|\/)(tests?|__tests__|spec|specs|testdata|test_data|fixtures?|e2e|testing|__snapshots__)(\/|$)|(^|\/)test_[^/]*$|[._-](test|tests|spec)\.[^/]+$|_test\.go$|Tests?\.(cs|java|kt)$|(^|\/)conftest\.py$/i;
const DOC = /\.(md|mdx|rst|txt|adoc)$|(^|\/)(CHANGELOG|CHANGES|NEWS|HISTORY|SECURITY)[^/]*$/i;
const HINT = /\bcve\b|ghsa|secur|vulnerab|saniti[sz]|travers|inject|\bxss\b|csrf|ssrf|overflow|exploit|attack|malicious|\bunsafe\b|escape/i;
const GROUPS = { C: 'C/C++', 'C++': 'C/C++', JavaScript: 'JS/TS', TypeScript: 'JS/TS' };
const EXPECTED = { Go: 'Go', PyPI: 'Python', npm: 'JS/TS', Maven: 'Java/Kotlin', Packagist: 'PHP', 'crates.io': 'Rust', NuGet: 'C#', RubyGems: 'Ruby', GIT: 'C/C++' };
const HUGE = new Set(['torvalds/linux', 'gregkh/linux', 'chromium/chromium', 'llvm/llvm-project', 'microsoft/vscode', 'tensorflow/tensorflow', 'pytorch/pytorch', 'kubernetes/kubernetes', 'mozilla/gecko-dev', 'openjdk/jdk', 'freebsd/freebsd-src', 'apple/darwin-xnu']);
const FIXED_IDENTITY = { GIT_AUTHOR_NAME: 'security-fixes-v1', GIT_AUTHOR_EMAIL: 'benchmark@invalid', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: 'security-fixes-v1', GIT_COMMITTER_EMAIL: 'benchmark@invalid', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };

const language = file => sourceLanguage(file) ?? (/\.c$/i.test(file) ? 'C' : null);
const group = lang => GROUPS[lang] ?? (lang === 'Java' || lang === 'Kotlin' ? 'Java/Kotlin' : lang);
function classify(file) {
  if (TEST.test(file)) return 'test';
  if (DOC.test(file)) return 'doc';
  return language(file) ? 'source' : 'other';
}
const order = ids => [...ids].sort((a, b) => sha([SALT, a]).localeCompare(sha([SALT, b])));

/** Parses `git diff --raw -z` and `--numstat -z` output for one commit range. */
function changeList(raw, numstat) {
  const parts = raw.toString('utf8').split('\0'), out = [];
  for (let i = 0; i < parts.length && parts[i]; i += 2) {
    const [oldMode, newMode, oldSha, newSha, status] = parts[i].slice(1).split(' ');
    out.push({ path: parts[i + 1], oldMode, newMode, oldSha, newSha, status });
  }
  const counts = new Map();
  const n = numstat.toString('utf8').split('\0').filter(Boolean);
  for (const row of n) { const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(row); if (m) counts.set(m[3], m[1] === '-' ? null : Number(m[1]) + Number(m[2])); }
  return out.map(c => ({ ...c, lines: counts.has(c.path) ? counts.get(c.path) : null }));
}

/** Decides whether a fix is usable; returns { reason } or { sources }. */
function screen(changes) {
  if (changes.some(c => !safePath(c.path) || sensitive(c.path))) return { reason: 'UNSAFE_PATH' };
  if (changes.some(c => c.lines === null)) return { reason: 'BINARY_CHANGE' };
  const kinds = changes.map(c => ({ ...c, kind: classify(c.path) }));
  if (kinds.some(c => c.kind === 'other')) return { reason: 'NON_SOURCE_CHANGE' };
  const sources = kinds.filter(c => c.kind === 'source');
  if (!sources.length) return { reason: 'NO_SOURCE_CHANGE' };
  if (sources.length > 6) return { reason: 'TOO_MANY_SOURCE_FILES' };
  if (sources.some(c => !['100644', '100755', '000000'].includes(c.oldMode) || !['100644', '100755', '000000'].includes(c.newMode))) return { reason: 'UNSUPPORTED_MODE' };
  const lines = sources.reduce((n, c) => n + c.lines, 0);
  if (lines < 2 || lines > 300) return { reason: 'SOURCE_LINES_OUT_OF_RANGE' };
  const groups = new Set(sources.map(c => group(language(c.path))));
  if (groups.size > 1) return { reason: 'MIXED_LANGUAGES' };
  return { sources, lines, group: [...groups][0], language: language(sources[0].path) };
}

/** Head-side line ranges of each hunk in a unified=0 diff, per file: the lines a reviewer would comment on. */
function headHunks(diff) {
  const out = [];
  let file = null;
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) { file = row === '+++ /dev/null' ? null : row.slice(6); continue; }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (!m || !file) continue;
    const start = Number(m[1]), count = m[2] === undefined ? 1 : Number(m[2]);
    out.push(count === 0 ? { path: file, start_line: Math.max(1, start), end_line: start + 1 } : { path: file, start_line: start, end_line: start + count - 1 });
  }
  return out;
}

function hasObject(directory, id) { try { git(directory, ['cat-file', '-e', id]); return true; } catch { return false; } }

async function ensureBlob(directory, repo, ref, file, id) {
  if (/^0+$/.test(id) || hasObject(directory, id)) return;
  const url = `https://raw.githubusercontent.com/${repo}/${ref}/` + file.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw Object.assign(Error(`raw ${res.status}`), { reason: 'BLOB_DOWNLOAD_FAILED' });
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > 2 * 1024 * 1024) throw Object.assign(Error('blob too large'), { reason: 'BLOB_TOO_LARGE' });
  const actual = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
  if (actual !== id) throw Object.assign(Error('blob identity mismatch'), { reason: 'BLOB_IDENTITY_MISMATCH' });
  if (git(directory, ['hash-object', '-w', '--stdin'], 1024, bytes).toString().trim() !== id) throw Error('Git object write mismatch');
}

/** F': the parent tree with only the fix's source changes, as a deterministic local commit. */
function sourceOnlyFix(directory, parent, fixSha, sources, allChanges) {
  if (sources.length === allChanges.length) return fixSha;
  const index = path.join(directory, `pullpilot-index-${process.pid}`);
  const env = { ...process.env, ...FIXED_IDENTITY, GIT_INDEX_FILE: index, GIT_TERMINAL_PROMPT: '0' };
  const run = (args, input) => execFileSync('git', ['--no-pager', '-c', 'core.hooksPath=', ...args], { cwd: directory, env, input, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 60000 }).toString().trim();
  try {
    run(['read-tree', parent]);
    for (const c of sources) {
      // --force-remove needs a work tree; --index-info with mode 0 removes the entry in a bare repository.
      if (c.status === 'D') run(['update-index', '--index-info'], `0 ${'0'.repeat(40)}\t${c.path}\n`);
      else run(['update-index', '--add', '--cacheinfo', `${c.newMode},${c.newSha},${c.path}`]);
    }
    const tree = run(['write-tree']);
    return run(['commit-tree', tree, '-p', parent], 'fixed\n');
  } finally { fs.rmSync(index, { force: true }); }
}

function saveResolution(directory, item) {
  const file = path.join(directory, 'pullpilot-comparisons.json'), data = fs.existsSync(file) ? read(file) : {};
  data[`${item.baseSha}:${item.headSha}`] = { sourceCommit: item.baseSha, headSha: item.headSha, baseSha: item.baseSha, method: 'direct-range-security-fix' };
  writeJson(file, data);
}

async function buildOne(store, candidate) {
  const repo = candidate.repo;
  if (!safeRepo(repo)) return { reason: 'INVALID_REPO' };
  if (HUGE.has(repo.toLowerCase())) return { reason: 'HUGE_REPO' };
  const directory = repositoryDirectory(store, repo);
  fs.mkdirSync(directory, { recursive: true });
  if (!fs.existsSync(path.join(directory, 'HEAD'))) git(directory, ['init', '--quiet', '--bare', '.']);
  const gitFetch = (ref, depth, filter) => runGitNetwork(['--no-replace-objects', '-c', 'credential.helper=', '-c', 'core.hooksPath=', 'fetch', '--no-tags',
    '--no-recurse-submodules', `--depth=${depth}`, `--filter=${filter}`, `https://github.com/${repo}.git`, ref],
    { cwd: directory, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }, windowsHide: true });
  // Screening needs only the two trees and the changed source files; repository context is fetched after acceptance.
  try { await gitFetch(candidate.fixSha, 2, 'blob:none'); } catch (error) { return { reason: error.reason ?? 'GIT_FETCH_FAILED' }; }
  const parents = git(directory, ['rev-list', '--parents', '-n', '1', candidate.fixSha]).toString().trim().split(' ').slice(1);
  if (parents.length !== 1) return { reason: 'NOT_SINGLE_PARENT' };
  const parent = parents[0];
  const raw = git(directory, ['diff', '--raw', '--abbrev=40', '--no-renames', '-z', parent, candidate.fixSha, '--']);
  const listed = changeList(raw, Buffer.alloc(0)).map(c => ({ ...c, lines: 0 }));
  const early = screen(listed);
  if (early.reason && early.reason !== 'SOURCE_LINES_OUT_OF_RANGE') return { reason: early.reason };
  const sourcePaths = listed.filter(c => classify(c.path) === 'source');
  try {
    for (const c of sourcePaths) { await ensureBlob(directory, repo, parent, c.path, c.oldSha); await ensureBlob(directory, repo, candidate.fixSha, c.path, c.newSha); }
  } catch (error) { return { reason: error.reason ?? 'BLOB_DOWNLOAD_FAILED' }; }
  const counts = changeList(raw, git(directory, ['diff', '--numstat', '--no-renames', '-z', parent, candidate.fixSha, '--', ...sourcePaths.map(c => c.path)]));
  const s = screen(counts.map(c => classify(c.path) === 'source' ? c : { ...c, lines: 0 }));
  if (s.reason) return { reason: s.reason };
  try { await gitFetch(parent, 1, 'blob:limit=65537'); } catch (error) { return { reason: error.reason ?? 'GIT_FETCH_FAILED' }; }
  const fixed = sourceOnlyFix(directory, parent, candidate.fixSha, s.sources, listed);
  const common = { instanceId: candidate.id, repository: repo, prNumber: 0, url: `https://github.com/${repo}`, language: s.language };
  const bug = { id: `${candidate.id}@bug`, ...common, baseSha: fixed, headSha: parent };
  const control = { id: `${candidate.id}@fixed`, ...common, baseSha: parent, headSha: fixed };
  const frozen = [];
  for (const item of [bug, control]) {
    saveResolution(directory, item);
    try { frozen.push({ ...item, snapshotSha256: putObject(store, snapshotFromGit(directory, item)) }); }
    catch (error) { return { reason: error.reason ?? 'SNAPSHOT_FAILED', detail: String(error.message).slice(0, 200) }; }
  }
  const bugDiff = git(directory, ['-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-renames', '--unified=0', fixed, parent, '--'], 1024 * 1024).toString('utf8');
  const removed = bugDiff.split('\n').filter(l => l.startsWith('-') && !l.startsWith('---')).join('\n');
  return { cases: frozen, hunks: headHunks(bugDiff), parent, fixed, synthetic: fixed !== candidate.fixSha,
    sourceFiles: s.sources.length, sourceLines: s.lines, group: s.group, hint: HINT.test(removed) };
}

async function build({ store, candidatesFile, perLanguage = 8, maxAttempts = 400 }) {
  const manifestFile = path.join(store, 'pairs.json');
  const manifest = fs.existsSync(manifestFile) ? read(manifestFile) : { schemaVersion: 1, salt: SALT, perLanguage, attempts: [], pairs: [] };
  const lines = fs.readFileSync(candidatesFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const seen = new Set(), candidates = [];
  for (const c of lines) { const key = c.fixSha; if (seen.has(key)) continue; seen.add(key); candidates.push(c); }
  const byId = new Map(candidates.map(c => [c.id, c]));
  const tried = new Set(manifest.attempts.map(a => a.id));
  const repos = new Set(manifest.pairs.map(p => p.repo.toLowerCase()));
  const filled = g => manifest.pairs.filter(p => p.group === g).length >= perLanguage;
  let attempts = 0;
  for (const id of order(byId.keys())) {
    const c = byId.get(id);
    // One pair per repository, and at most two failed tries per repository so a project with hundreds of
    // advisories cannot use up the attempt budget.
    const failures = manifest.attempts.filter(a => a.repo.toLowerCase() === c.repo.toLowerCase() && a.outcome !== 'BUILT').length;
    if (tried.has(id) || repos.has(c.repo.toLowerCase()) || failures >= 2 || filled(EXPECTED[c.ecosystem])) continue;
    if (attempts++ >= maxAttempts) break;
    console.log(`Trying ${id} ${c.repo}`);
    let result;
    try { result = await buildOne(store, c); } catch (error) { result = { reason: 'UNEXPECTED', detail: String(error.message).slice(0, 200) }; }
    if (result.cases && filled(result.group)) result = { reason: 'LANGUAGE_QUOTA_FULL' };
    manifest.attempts.push({ id, repo: c.repo, ecosystem: c.ecosystem, outcome: result.reason ?? 'BUILT', ...(result.detail ? { detail: result.detail } : {}) });
    if (result.cases) {
      repos.add(c.repo.toLowerCase());
      manifest.pairs.push({ id, repo: c.repo, ecosystem: c.ecosystem, published: c.published, cwes: c.cwes, severity: c.severity, summary: c.summary,
        fixSha: c.fixSha, parent: result.parent, fixed: result.fixed, synthetic: result.synthetic, group: result.group,
        sourceFiles: result.sourceFiles, sourceLines: result.sourceLines, hint: result.hint, hunks: result.hunks, cases: result.cases });
      console.log(`  BUILT ${result.group} ${result.sourceLines} lines${result.hint ? ' (hint)' : ''}`);
    } else console.log(`  skipped: ${result.reason}`);
    writeJson(manifestFile, manifest);
    if (Object.values(EXPECTED).every(filled)) break;
  }
  return manifest;
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['candidates', 'store', 'per-language', 'max-attempts']);
  if (!o.candidates) throw Error('Require --candidates');
  build({ store: path.resolve(o.store ?? '.benchmark-datasets/security-fixes'), candidatesFile: o.candidates,
    perLanguage: Number(o['per-language'] ?? 8), maxAttempts: Number(o['max-attempts'] ?? 400) })
    .then(m => { const g = {}; for (const p of m.pairs) g[p.group] = (g[p.group] ?? 0) + 1; console.log(JSON.stringify({ pairs: m.pairs.length, byLanguage: g, attempts: m.attempts.length })); })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { classify, screen, changeList, headHunks, language, group, order, sourceOnlyFix };
