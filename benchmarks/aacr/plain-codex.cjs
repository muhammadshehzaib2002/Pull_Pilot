'use strict';
// "Codex on its own" baseline: plain Codex reviews the same AACR PRs as a saved Pull Pilot run,
// with a plain prompt, read-only repo access and no Pull Pilot code. Output is scored by location-score.cjs.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { execFileSync } = require('node:child_process');
const { read, writeJson, exactSha, safeRepo, safePath, cliArgs } = require('../pr-scale/common.cjs');
const { subscriptionEnv, launch, preflight, failure } = require('./codex-client.cjs');
const { readPlanLimitsWithRetry } = require('./codex-limits.cjs');
const { runGitNetwork } = require('./git-network.cjs');

const PROMPT = [
  'Review the change in the last commit of this repository for bugs. Run `git diff HEAD~1 HEAD` to see it,',
  'and read any other files you need. Report real problems the change introduces: bugs, security issues,',
  'crashes, data loss or wrong behaviour. Skip style nits. For each problem give the file path relative to',
  'the repository root, the line number in the new version of the file, a severity and a short explanation.',
  'If you find no real problems, return an empty list.',
].join(' ');

/** Same model/login settings as codex-client, shell on, Codex's own read-only sandbox (no writes, no network).
 * That sandbox can still read outside the repo, so every command is logged and audited by outsideRepo(). */
function plainSettings() {
  return ['forced_login_method="chatgpt"', 'model_provider="openai"', 'approval_policy="never"', 'web_search="disabled"',
    'features.apps=false', 'features.plugins=false', 'features.hooks=false', 'features.multi_agent=false',
    'features.memories=false', 'features.browser_use=false', 'features.computer_use=false', 'mcp_servers={}',
    'hide_agent_reasoning=true', 'history.persistence="none"'];
}
function plainArgs({ model, schema }) {
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(model)) throw Error('Invalid Codex model name');
  return ['exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check', '--json', '--color', 'never',
    '--sandbox', 'read-only', '--model', model, '--output-schema', schema, ...plainSettings().flatMap(v => ['-c', v]), '-'];
}
/** Commands that name an absolute path, a parent folder, home, or benchmark data: a possible look outside the PR. */
const outsideRepo = command => /(^|[\s'"=:])(\/(?!dev\/null)|~|\.\.\/)|benchmark|aacr|pull_?pilot|\.codex/i
  .test(command.replace(/^\/bin\/(z|ba)?sh -lc /, ''));

/** Like parseEvents, but shell commands are expected; they are counted, not refused. */
function parsePlainEvents(result, model) {
  const usage = []; let final = null, completed = false, failed = false; const commands = [];
  for (const line of result.stdout.split(/\r?\n/).filter(Boolean)) {
    let event; try { event = JSON.parse(line); } catch { throw failure('CODEX_INVALID_EVENT_STREAM', usage); }
    if (event.type === 'turn.completed') {
      completed = true; const u = event.usage;
      if (u && Number.isSafeInteger(u.input_tokens) && Number.isSafeInteger(u.output_tokens)) usage.push({ provider: 'CODEX_PLAN', model,
        inputTokens: u.input_tokens, outputTokens: u.output_tokens, cachedInputTokens: Number.isSafeInteger(u.cached_input_tokens) ? u.cached_input_tokens : null });
    }
    if (['turn.failed', 'error'].includes(event.type)) failed = true;
    if (event.type === 'item.completed' && event.item?.type === 'command_execution') commands.push(String(event.item.command));
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') final = event.item.text;
  }
  if (result.expired) throw failure('CODEX_TIMEOUT_UNCONFIRMED', usage);
  if (result.exitCode || failed || !completed) {
    const text = result.stdout + '\n' + result.stderr;
    throw failure(/usage limit|rate.limit|quota/i.test(text) ? 'CODEX_PLAN_LIMIT' : /sign in|not logged|authentication/i.test(text)
      ? 'CODEX_CHATGPT_LOGIN_REQUIRED' : 'CODEX_REQUEST_FAILED', usage);
  }
  let raw; try { raw = JSON.parse(final); } catch { throw failure('CODEX_INVALID_FINAL_JSON', usage); }
  if (!Array.isArray(raw?.findings)) throw failure('CODEX_INVALID_FINAL_JSON', usage);
  const findings = raw.findings.filter(f => safePath(f.filePath) && Number.isSafeInteger(f.lineNumber) && f.lineNumber > 0)
    .map(({ filePath, lineNumber, severity, issue }) => ({ filePath, lineNumber, severity, issue }));
  return { findings, dropped: raw.findings.length - findings.length, usage, commands, outsideRepoCommands: commands.filter(outsideRepo) };
}

const gitEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
// core.longpaths: some PRs (e.g. ppy/osu) have paths past Windows' 260-character limit; ignored elsewhere.
const gitRun = (cwd, args) => execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=', '-c', 'core.longpaths=true', ...args],
  { cwd, env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** Full-blob depth-1 fetch of one commit into a bare cache; the prepared AACR cache drops blobs over 64 KB. */
async function fetchCommit(cache, repository, sha) {
  try { if (gitRun(cache, ['cat-file', '-t', sha]).toString().trim() === 'commit') return; } catch { /* not cached yet */ }
  await runGitNetwork(['-c', 'credential.helper=', '-c', 'core.hooksPath=', 'fetch', '--no-tags', '--no-recurse-submodules', '--depth=1',
    `https://github.com/${repository}.git`, sha], { cwd: cache, env: gitEnv() }, { timeoutMs: 600000 });
}

/** Two synthetic commits (merge-base tree, then PR head tree): no PR title, messages, or later history to leak the fix. */
async function buildWorkspace(storeDir, workRoot, item) {
  if (!safeRepo(item.repository) || !exactSha(item.baseSha) || !exactSha(item.headSha)) throw Error('Invalid case identity');
  const cache = path.join(storeDir, 'repos', item.repository.replace('/', '__') + '.git');
  if (!fs.existsSync(path.join(cache, 'HEAD'))) { fs.mkdirSync(cache, { recursive: true }); gitRun(cache, ['init', '--quiet', '--bare', '.']); }
  await fetchCommit(cache, item.repository, item.baseSha); await fetchCommit(cache, item.repository, item.headSha);
  const work = path.join(workRoot, item.instanceId.replace(/[^\w.@-]/g, '_'));
  fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
  const id = ['-c', 'user.name=benchmark', '-c', 'user.email=benchmark@example.invalid', '-c', 'commit.gpgsign=false'];
  // tar runs inside the workspace: `tar -C C:\...` reads the drive letter as a remote host on Windows.
  const extract = sha => execFileSync('sh', ['-c', 'git -C "$1" archive --format=tar "$2" | tar -x', 'sh', cache, sha], { cwd: work, env: gitEnv(), stdio: 'ignore' });
  gitRun(work, ['init', '--quiet']);
  extract(item.baseSha); gitRun(work, ['add', '-A', '-f']); gitRun(work, [...id, 'commit', '--quiet', '--allow-empty', '-m', 'base']);
  for (const name of fs.readdirSync(work)) if (name !== '.git') fs.rmSync(path.join(work, name), { recursive: true, force: true });
  extract(item.headSha); gitRun(work, ['add', '-A', '-f']); gitRun(work, [...id, 'commit', '--quiet', '--allow-empty', '-m', 'change']);
  return work;
}

/** The first N PRs in lock order; with a saved Pull Pilot status, only the ones it completed. */
function selectCases(lock, status, maxCases) {
  const done = status && new Set(status.coverage.filter(c => c.status === 'COMPLETE').map(c => c.caseId));
  return lock.cases.filter(c => !done || done.has(c.id)).slice(0, maxCases);
}

async function run(opts) {
  const lock = read(opts.lock), status = opts.status ? read(opts.status) : null, cases = selectCases(lock, status, opts.maxCases);
  const runFile = path.join(opts.out, 'plain-codex-run.json');
  fs.mkdirSync(opts.out, { recursive: true });
  const identity = await preflight(opts.codex);
  const value = fs.existsSync(runFile) ? read(runFile) : { schemaVersion: 1, workflow: 'CODEX_PLAIN_REVIEW', model: opts.model,
    cliVersion: identity.cliVersion, prompt: PROMPT, comparedWith: opts.status ? path.basename(opts.status) : null, lockSha256: lock.datasetSha256,
    startedAt: new Date().toISOString(), plannedPRs: cases.map(c => c.id), results: [] };
  for (const item of cases) {
    if (value.results.some(r => r.caseId === item.id && r.status === 'COMPLETE')) continue;
    const limits = await readPlanLimitsWithRetry(opts.codex);
    const used = Math.max(limits.primary?.usedPercent ?? 0, limits.secondary?.usedPercent ?? 0);
    if (used >= opts.maxUsedPercent) { value.stopReason = `USAGE_AT_${used}_PERCENT`; break; }
    value.results = value.results.filter(r => r.caseId !== item.id);
    const started = Date.now(); let entry;
    try {
      console.log(`Reviewing ${item.repository} PR #${item.prNumber}`);
      const work = await buildWorkspace(opts.store, opts.work, item);
      const result = await launch(opts.codex, plainArgs({ model: opts.model, schema: opts.schema }),
        { env: subscriptionEnv(), cwd: work, input: PROMPT, timeoutMs: opts.timeoutMs });
      const parsed = parsePlainEvents(result, opts.model);
      entry = { caseId: item.id, status: 'COMPLETE', ...parsed };
    } catch (error) {
      entry = { caseId: item.id, status: 'FAILED', reason: error.reason ?? 'WORKSPACE_FAILED', usage: error.usage ?? [], findings: [] };
    }
    entry.seconds = Math.round((Date.now() - started) / 1000); entry.usageAfter = used;
    value.results.push(entry); writeJson(runFile, value);
    console.log(`  ${entry.status}${entry.reason ? ' ' + entry.reason : ''}: ${entry.findings.length} findings, ${entry.commands?.length ?? 0} commands, ${entry.outsideRepoCommands?.length ?? 0} outside, ${entry.seconds}s`);
    if (entry.reason === 'CODEX_PLAN_LIMIT') { value.stopReason = 'CODEX_PLAN_LIMIT'; break; }
  }
  value.finishedAt = new Date().toISOString(); writeJson(runFile, value);
  return value;
}

async function main() {
  const o = cliArgs(process.argv.slice(2), ['lock', 'status', 'max-cases', 'model', 'out', 'store', 'work', 'max-used-percent', 'timeout-minutes', 'codex']);
  if (!o.lock || !o.out) throw Error('Require --lock --out (--status optional)');
  await run({ lock: path.resolve(o.lock), status: o.status && path.resolve(o.status), out: path.resolve(o.out), maxCases: Number(o['max-cases'] ?? 20),
    model: o.model ?? 'gpt-6.1-sol', store: path.resolve(o.store ?? '.benchmark-datasets/aacr-plain'),
    work: path.resolve(o.work ?? path.join(os.tmpdir(), 'pullpilot-plain-codex')), maxUsedPercent: Number(o['max-used-percent'] ?? 85),
    timeoutMs: Number(o['timeout-minutes'] ?? 20) * 60000, codex: o.codex ?? 'codex',
    schema: path.resolve(__dirname, 'plain-codex-output-schema.json') });
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { PROMPT, plainSettings, outsideRepo, plainArgs, parsePlainEvents, selectCases, buildWorkspace };
