'use strict';
// Alibaba Open Code Review (OCR) on the same AACR PRs as the saved Pull Pilot re-check and the plain-Codex baseline.
// Same two-commit workspaces as plain-codex.cjs (no PR title, messages or later history), OCR's own defaults
// (rules, effort, filtering, tools), and the same model through OCR's Sign in with ChatGPT provider.
// Output matches plain-codex-run.json, so plain-codex-score.cjs scores it on the identical denominators.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { read, writeJson, safePath, cliArgs } = require('../pr-scale/common.cjs');
const { readPlanLimitsWithRetry } = require('./codex-limits.cjs');
const { buildWorkspace, selectCases } = require('./plain-codex.cjs');

const PROVIDER = 'chatgpt';

function ocrArgs({ repo, model, output }) {
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(model)) throw Error('Invalid model name');
  return ['review', '--repo', repo, '--commit', 'HEAD', '--provider', PROVIDER, '--model', model,
    '--format', 'json', '--audience', 'agent', '--output', output];
}

/** Runs OCR with a hard process deadline; resolves with exit code, output and whether it was killed. */
function execute(executable, args, cwd, timeoutMs) {
  return new Promise(resolve => {
    const child = spawn(executable, args, { cwd, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', expired = false;
    child.stdout.on('data', d => { stdout = (stdout + d).slice(-200000); });
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-200000); });
    const timer = setTimeout(() => { expired = true; child.kill(); }, timeoutMs);
    child.on('error', error => { clearTimeout(timer); resolve({ exitCode: -1, stdout, stderr: stderr + String(error), expired }); });
    child.on('close', exitCode => { clearTimeout(timer); resolve({ exitCode, stdout, stderr, expired }); });
  });
}

const failure = (reason, extra = {}) => Object.assign(Error(reason), { reason, ...extra });

/** OCR JSON -> { status, findings, coverage, usage }. COMPLETE needs a complete run with no failed or budget-cut groups. */
function parseOcr(raw, { exitCode, model, stderr }) {
  const text = String(stderr || '');
  if (!raw || typeof raw !== 'object' || !(Array.isArray(raw.comments) || raw.comments === null)) {
    throw failure(/usage.limit|rate.limit|quota|429/i.test(text) ? 'OCR_PLAN_LIMIT'
      : /sign in|not signed|auth/i.test(text) ? 'OCR_LOGIN_REQUIRED' : 'OCR_INVALID_OUTPUT');
  }
  if (raw.llm?.provider !== PROVIDER || raw.llm?.model !== model) throw failure('OCR_MODEL_IDENTITY_MISMATCH');
  const all = (raw.comments || []).filter(c => c && typeof c.path === 'string' && typeof c.content === 'string');
  const findings = all.filter(c => safePath(c.path) && Number.isSafeInteger(c.start_line) && c.start_line > 0)
    .map(c => ({ filePath: c.path, lineNumber: c.start_line, endLine: Number.isSafeInteger(c.end_line) ? c.end_line : null,
      severity: c.severity ?? null, category: c.category ?? null, issue: c.content }));
  const cov = raw.manifest?.coverage ?? {};
  const n = key => Array.isArray(cov[key]) ? cov[key].length : null;
  const coverage = { selected: n('selected'), completed: n('completed'), reused: n('reused'), failed: n('failed'), waived: n('waived'),
    terminalState: raw.manifest?.terminal_state ?? null, runFailure: raw.manifest?.run_failure ?? null };
  const s = raw.summary ?? {}, int = v => Number.isSafeInteger(v) ? v : null;
  const usage = [{ provider: 'CHATGPT_PLAN', model, inputTokens: int(s.input_tokens), outputTokens: int(s.output_tokens),
    totalTokens: int(s.total_tokens), cachedInputTokens: int(s.cache_read_tokens) }];
  const complete = exitCode === 0 && raw.status === 'complete' && coverage.terminalState === 'complete'
    && !coverage.runFailure && coverage.failed === 0 && !s.budget_exceeded;
  return { status: complete ? 'COMPLETE' : 'PARTIAL', reason: complete ? undefined : 'OCR_INCOMPLETE_REVIEW',
    findings, unanchored: all.length - findings.length, coverage, usage };
}

async function run(opts) {
  const lock = read(opts.lock), status = opts.status ? read(opts.status) : null, cases = selectCases(lock, status, opts.maxCases);
  const runFile = path.join(opts.out, 'ocr-run.json');
  fs.mkdirSync(opts.out, { recursive: true });
  const version = (await execute(opts.ocr, ['--version'], opts.out, 30000)).stdout.trim().split(/\r?\n/)[0];
  const value = fs.existsSync(runFile) ? read(runFile) : { schemaVersion: 1, workflow: 'ALIBABA_OCR_REVIEW', tool: version,
    provider: PROVIDER, model: opts.model, settings: 'OCR defaults: effort medium, review filter on, built-in rules, concurrency 8; API reasoning effort left at provider default',
    lockSha256: lock.datasetSha256, startedAt: new Date().toISOString(), plannedPRs: cases.map(c => c.id), results: [] };
  if (value.tool !== version || value.model !== opts.model) throw Error(`Run was started with ${value.tool} / ${value.model}; refusing to mix`);
  for (const item of cases) {
    if (value.results.some(r => r.caseId === item.id && r.status === 'COMPLETE')) continue;
    let used = null;
    if (opts.codex) {
      const limits = await readPlanLimitsWithRetry(opts.codex);
      used = Math.max(limits.primary?.usedPercent ?? 0, limits.secondary?.usedPercent ?? 0);
      if (used >= opts.maxUsedPercent) { value.stopReason = `USAGE_AT_${used}_PERCENT`; break; }
    }
    value.results = value.results.filter(r => r.caseId !== item.id);
    const started = Date.now(); let entry;
    try {
      console.log(`Reviewing ${item.repository} PR #${item.prNumber}`);
      const work = await buildWorkspace(opts.store, opts.work, item);
      const output = path.join(opts.out, 'raw', item.id.replace(/[^\w.@-]/g, '_') + '.json');
      fs.mkdirSync(path.dirname(output), { recursive: true }); fs.rmSync(output, { force: true });
      const result = await execute(opts.ocr, ocrArgs({ repo: work, model: opts.model, output }), work, opts.timeoutMs);
      if (result.expired) throw failure('OCR_TIMEOUT');
      let raw = null; try { raw = JSON.parse(fs.readFileSync(output, 'utf8')); } catch { /* parseOcr classifies */ }
      entry = { caseId: item.id, ...parseOcr(raw, { exitCode: result.exitCode, model: opts.model, stderr: result.stderr }) };
      if (entry.status !== 'COMPLETE') entry.stderrTail = result.stderr.slice(-2000);
    } catch (error) {
      entry = { caseId: item.id, status: 'FAILED', reason: error.reason ?? 'WORKSPACE_FAILED', detail: error.reason ? undefined : String(error.message).slice(0, 500), findings: [], usage: [] };
    }
    entry.seconds = Math.round((Date.now() - started) / 1000); entry.usageBefore = used;
    value.results.push(entry); writeJson(runFile, value);
    console.log(`  ${entry.status}${entry.reason ? ' ' + entry.reason : ''}: ${entry.findings.length} findings, ${entry.seconds}s`);
    if (['OCR_PLAN_LIMIT', 'OCR_LOGIN_REQUIRED', 'OCR_MODEL_IDENTITY_MISMATCH'].includes(entry.reason)) { value.stopReason = entry.reason; break; }
  }
  value.finishedAt = new Date().toISOString(); writeJson(runFile, value);
  return value;
}

async function main() {
  const o = cliArgs(process.argv.slice(2), ['lock', 'status', 'max-cases', 'model', 'out', 'store', 'work', 'max-used-percent', 'timeout-minutes', 'ocr', 'codex']);
  if (!o.lock || !o.out || !o.ocr) throw Error('Require --lock --out --ocr (--status, --codex optional)');
  await run({ lock: path.resolve(o.lock), status: o.status && path.resolve(o.status), out: path.resolve(o.out), maxCases: Number(o['max-cases'] ?? 20),
    model: o.model ?? 'gpt-6.1-sol', store: path.resolve(o.store ?? '.benchmark-datasets/aacr-plain'),
    work: path.resolve(o.work ?? path.join(os.tmpdir(), 'pullpilot-ocr-aacr')), maxUsedPercent: Number(o['max-used-percent'] ?? 85),
    timeoutMs: Number(o['timeout-minutes'] ?? 45) * 60000, ocr: path.resolve(o.ocr), codex: o.codex === 'none' ? null : (o.codex ?? 'codex') });
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { PROVIDER, ocrArgs, parseOcr };
