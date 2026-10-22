// Local matched-input pilot. No customer repositories, published PRs or auto-replays.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { sha, corpusHash, labelTemplate, score, markdown } = require('./lib.cjs');
const { inputFor, implementationHash } = require('./run.cjs');
const { writeJson } = require('./artifact-store.cjs');
const { materialize, normalizeOcr } = require('./alibaba-adapter.cjs');
const { qualityComparison } = require('./quality-comparison.cjs');
const root = path.resolve(__dirname, '..');
const pilot = require('./evaluations/alibaba-pilot-v1.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const benchmarkError = message => Object.assign(new Error(message), { safe: true });

function cliArgs(argv) {
  const out = {}, allowed = new Set(['mode', 'out', 'ocr-exe', 'provider', 'model', 'cases', 'corpus', 'timeout-ms', 'reuse-native', 'reuse-vendor', 'delay-ms']);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.slice(2);
    if (!argv[i]?.startsWith('--') || !allowed.has(key) || out[key] !== undefined || !argv[i + 1] || argv[i + 1].startsWith('--')) throw benchmarkError('Expected supported unique --option value pairs');
    out[key] = argv[i + 1];
  }
  if (!['prepare', 'run', 'report'].includes(out.mode || 'prepare')) throw benchmarkError('Mode must be prepare, run or report');
  return out;
}
function childEnvironment(home, provider, key, model) {
  const env = {};
  // Do not give OCR database, GitHub, other provider, shell-config or vault secrets.
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(?:path|systemroot|windir|comspec|pathext|temp|tmp|tmpdir|lang|lc_all|https?_proxy|no_proxy|ssl_cert_file|ssl_cert_dir|node_extra_ca_certs)$/i.test(name)) env[name] = value;
  }
  Object.assign(env, { HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(home, 'empty-gitconfig'), GIT_TERMINAL_PROMPT: '0',
    OTEL_SDK_DISABLED: 'true', OCR_LLM_TIMEOUT: '90', NO_COLOR: '1',
    [provider === 'GEMINI' ? 'GEMINI_MODEL' : 'GROK_MODEL']: model });
  if (key) {
    env[provider === 'GEMINI' ? 'GEMINI_API_KEY' : 'GROK_API_KEY'] = key;
    if (provider === 'GROK') env.XAI_API_KEY = key;
  }
  return env;
}
function execute(executable, args, options, timeoutMs) {
  return new Promise(resolve => {
    const start = performance.now(); let stdout = '', stderr = '', timedOut = false, overflow = false;
    const child = spawn(executable, args, { ...options, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = () => {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
      else child.kill('SIGKILL');
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    const collect = name => chunk => {
      if (stdout.length + stderr.length + chunk.length > 8 * 1024 * 1024) { overflow = true; stop(); return; }
      if (name === 'stdout') stdout += chunk.toString(); else stderr += chunk.toString();
    };
    child.stdout.on('data', collect('stdout')); child.stderr.on('data', collect('stderr'));
    child.on('error', () => { clearTimeout(timer); resolve({ exitCode: null, stdout, stderr, durationMs: performance.now() - start, error: 'process-start-failed' }); });
    child.on('close', code => { clearTimeout(timer); resolve({ exitCode: code, stdout, stderr, durationMs: performance.now() - start,
      error: timedOut ? 'process-timeout' : overflow ? 'output-limit' : undefined }); });
  });
}
function comparisonMarkdown(comparison, left, right, planned) {
  const l = comparison.left.metrics, r = comparison.right.metrics;
  const value = number => number === null ? 'unavailable' : number;
  const time = data => data.durationMs.median === null ? 'unavailable' : `${(data.durationMs.median / 1000).toFixed(2)} s`;
  const shared = new Set(comparison.matchedSuccessful.caseKeys);
  const sharedRun = run => ({ results: run.results.filter(row => shared.has(`${row.caseId}:${row.repetition}`)) });
  return '# PullPilot and Alibaba Open Code Review\n\n' +
    `Model requested on both sides: \`${left.model}\`. Alibaba CLI: \`${right.vendorVersion.split(/\r?\n/)[0]}\`.\n\n` +
    `Frozen selection: ${planned} cases. Paired attempts: ${comparison.pairedCaseAttempts}; shared successful cases: ${comparison.matchedSuccessful.cases}. Unattempted cases are not clean results.\n\n` +
    '| Measure | PullPilot | Alibaba OCR |\n| --- | --- | --- |\n' +
    `| Successful / attempted reviews | ${l.successfulCases} / ${l.cases} | ${r.successfulCases} / ${r.cases} |\n` +
    `| Known bugs found | ${l.detectedBugs} / ${l.knownBugs} | ${r.detectedBugs} / ${r.knownBugs} |\n` +
    `| Missed targets (includes failed reviews) | ${value(l.missedBugs)} | ${value(r.missedBugs)} |\n` +
    `| Unsupported defect comments | ${l.falseComments} | ${r.falseComments} |\n` +
    `| Duplicate / optional comments | ${l.duplicateComments} / ${l.nonBugComments} | ${r.duplicateComments} / ${r.nonBugComments} |\n` +
    `| Findings awaiting judgment | ${l.pendingComments} | ${r.pendingComments} |\n` +
    `| Attempts without usage receipts | ${comparison.operations.left.casesWithoutUsage} | ${comparison.operations.right.casesWithoutUsage} |\n` +
    `| Median successful duration (different timing scopes) | ${time(l)} | ${time(r)} |\n` +
    `| Reported input / output tokens | ${reportedTokens(left, 'inputTokens')} / ${reportedTokens(left, 'outputTokens')} | ${reportedTokens(right, 'inputTokens')} / ${reportedTokens(right, 'outputTokens')} |\n` +
    `| Input / output tokens on shared successful cases only | ${reportedTokens(sharedRun(left), 'inputTokens')} / ${reportedTokens(sharedRun(left), 'outputTokens')} | ${reportedTokens(sharedRun(right), 'inputTokens')} / ${reportedTokens(sharedRun(right), 'outputTokens')} |\n` +
    '| Currency cost | unavailable | unavailable |\n\n' +
    (comparison.adjudicationComplete ? 'Findings were source-audited; see labels and reviewer identity. This is not independent human validation.\n\n'
      : '**Accuracy judgment is pending.** Bug counts above are confirmed so far; do not rank the tools until every finding is adjudicated.\n\n') +
    'The code trees and behavioral contract are the same. PullPilot receives frozen context and uses its production group planner plus offline security probes; OCR can retrieve source through its own tools and uses its built-in rules, low effort, and normal filtering. ' +
    (left.provider === 'GEMINI' ? 'Gemini uses the native Google SDK in PullPilot and Google\'s OpenAI-compatible API in OCR. ' : '') +
    'Prompts, output caps, context selection and retry policies differ. OCR includes CLI startup and local tool work; PullPilot timing excludes process startup. Neither includes GitHub delivery.\n\n' +
    'Usage is provider-reported; missing records are not zero usage. OCR cache fields omitted from JSON remain unknown. No current pricing was supplied, so currency costs remain unavailable. The small authored development sample is not a production benchmark or evidence of statistical superiority.\n\n' +
    '## Limits\n\n' + comparison.limitations.map(text => `- ${text}`).join('\n') + '\n';
}
function reportedTokens(run, field) {
  const records = run.results.flatMap(result => result.usage || []).map(item => item[field]);
  const known = records.filter(Number.isFinite);
  return known.length ? `${known.reduce((sum, count) => sum + count, 0)}${known.length < records.length ? ' (partial)' : ''}` : 'unavailable';
}
function validateNativeReuse(run, corpus, provider, model, selected, implementation) {
  if (run.corpusSha256 !== corpusHash(corpus) || run.provider !== provider || run.model !== model
    || run.implementationSha256 !== implementation || !Array.isArray(run.results)) throw benchmarkError('Saved native run does not match corpus, provider, model or implementation');
  const rows = new Map();
  for (const result of run.results) {
    const item = selected.find(item => item.id === result.caseId);
    if (!item) continue;
    if (result.repetition !== 1 || rows.has(item.id) || result.inputSha256 !== sha(inputFor(item))) throw benchmarkError('Saved native input mismatch');
    rows.set(item.id, result);
  }
  return rows;
}
function validateVendorReuse(run, sourcePlan, corpus, provider, model, selected, settings) {
  if (run.corpusSha256 !== corpusHash(corpus) || run.model !== model || !Array.isArray(run.results)
    || sourcePlan.provider !== provider || sourcePlan.model !== model || sourcePlan.corpusSha256 !== run.corpusSha256
    || sourcePlan.executableSha256 !== pilot.ocrWindowsAmd64Sha256
    || JSON.stringify(sourcePlan.settings) !== JSON.stringify(settings)) throw benchmarkError('Saved vendor run does not match the frozen configuration');
  const rows = new Map();
  for (const result of run.results) {
    const item = selected.find(item => item.id === result.caseId);
    if (!item) continue;
    if (result.repetition !== 1 || rows.has(item.id) || result.inputSha256 !== sha(inputFor(item))
      || result.sourceTreesSha256 !== sha(require('./alibaba-adapter.cjs').fixtureFiles(item))) throw benchmarkError('Saved vendor input mismatch');
    rows.set(item.id, result);
  }
  return rows;
}
function report(directory, corpus) {
  const left = read(path.join(directory, 'pullpilot/run.json')), right = read(path.join(directory, 'alibaba/run.json'));
  const labels = name => {
    const file = path.join(directory, name, 'labels.json');
    const value = fs.existsSync(file) ? read(file) : labelTemplate(name === 'pullpilot' ? left : right, corpus);
    writeJson(file, value); return value;
  };
  const leftLabels = labels('pullpilot'), rightLabels = labels('alibaba');
  for (const [name, run, decisions] of [['pullpilot', left, leftLabels], ['alibaba', right, rightLabels]]) {
    const scored = score(run, corpus, decisions);
    writeJson(path.join(directory, name, 'report.json'), scored);
    fs.writeFileSync(path.join(directory, name, 'report.md'), markdown(run, scored, corpus));
  }
  const comparison = qualityComparison(corpus, left, right, leftLabels, rightLabels);
  writeJson(path.join(directory, 'comparison.json'), comparison);
  fs.writeFileSync(path.join(directory, 'comparison.md'), comparisonMarkdown(comparison, left, right, left.plannedCases.length));
  return comparison;
}

async function main() {
  const opts = cliArgs(process.argv.slice(2)), mode = opts.mode || 'prepare';
  const corpusPath = path.resolve(opts.corpus || path.join(__dirname, 'corpus.json')), corpus = read(corpusPath);
  const directory = path.resolve(opts.out || path.join(root, '.benchmark-runs', `alibaba-${Date.now()}`));
  if (mode === 'report') { report(directory, corpus); console.log('Updated comparison report.'); return; }
  if (fs.existsSync(directory)) throw benchmarkError('Output must be a fresh directory; paid attempts are never automatically replayed');
  const ids = opts.cases ? read(opts.cases) : pilot.cases;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length) throw benchmarkError('Choose 1-20 unique frozen case IDs');
  const selected = ids.map(id => { const item = corpus.cases.find(c => c.id === id); if (!item) throw benchmarkError('Unknown selected case'); return item; });
  const provider = opts.provider || pilot.provider;
  if (!['GEMINI', 'GROK'].includes(provider)) throw benchmarkError('Use GEMINI or GROK; credentials are never silently routed to another provider');
  const secrets = mode === 'run' && fs.existsSync(path.join(root, '.env.benchmark')) ? require('dotenv').parse(fs.readFileSync(path.join(root, '.env.benchmark'))) : {};
  const model = opts.model || secrets[`${provider}_MODEL`] || (provider === 'GEMINI' ? pilot.model : 'grok-4.7');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(model)) throw benchmarkError('Invalid model identifier');
  const keyName = provider === 'GEMINI' ? 'GEMINI_API_KEY' : 'GROK_API_KEY';
  const key = secrets[keyName] || process.env[keyName] || (provider === 'GEMINI' ? secrets.GOOGLE_API_KEY || process.env.GOOGLE_API_KEY : secrets.XAI_API_KEY || process.env.XAI_API_KEY);
  if (mode === 'run' && !key) throw benchmarkError(`No ${keyName} configured in the benchmark environment`);
  if (provider === 'GROK' && key?.startsWith('gsk_')) throw benchmarkError('The configured key is Groq-style, not xAI Grok. No request was sent.');
  const executable = path.resolve(opts['ocr-exe'] || path.join(root, '.benchmark-runs/alibaba-tools/ocr-v1.13.3.exe'));
  if (sha(fs.readFileSync(executable)) !== pilot.ocrWindowsAmd64Sha256) throw benchmarkError('CLI digest does not match the pinned official release');
  const timeoutMs = Number(opts['timeout-ms'] || pilot.timeoutMs);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000) throw benchmarkError('Timeout must be 1000-300000 ms');
  const delayMs = Number(opts['delay-ms'] || 0);
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 300000) throw benchmarkError('Delay must be 0-300000 ms');
  const version = execFileSync(executable, ['version'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim();
  if (!version.startsWith(`open-code-review v${pilot.ocrVersion} `)) throw benchmarkError('Unexpected CLI version');
  const reuseRun = opts['reuse-native'] ? read(opts['reuse-native']) : null;
  const implementation = implementationHash();
  const reused = reuseRun ? validateNativeReuse(reuseRun, corpus, provider, model, selected, implementation) : new Map();
  const settings = { effort: pilot.effort, timeoutMs, maxTokensBudget: pilot.maxTokensBudget, concurrency: 1, filtering: 'default', nativeStrategy: 'grouped' };
  const reuseVendor = opts['reuse-vendor'] ? read(opts['reuse-vendor']) : null;
  const reuseVendorPlan = reuseVendor ? read(path.resolve(path.dirname(opts['reuse-vendor']), '..', 'plan.private.json')) : null;
  const reusedVendor = reuseVendor ? validateVendorReuse(reuseVendor, reuseVendorPlan, corpus, provider, model, selected, settings) : new Map();
  const clean = value => { let text = String(value); for (const secret of [key, ...Object.values(secrets).filter(value => typeof value === 'string' && value.length > 20)]) if (secret) text = text.split(secret).join('[REDACTED]'); return text; };
  fs.mkdirSync(directory, { recursive: true });
  const prepared = [], vendorProvider = provider === 'GEMINI' ? 'gemini' : 'xai';
  for (const [index, item] of selected.entries()) {
    const blindId = `case-${String(index + 1).padStart(4, '0')}`;
    const home = path.join(directory, 'profiles', blindId), repo = path.join(directory, 'workspaces', blindId);
    fs.mkdirSync(path.join(home, '.opencodereview'), { recursive: true });
    fs.writeFileSync(path.join(home, 'empty-gitconfig'), '');
    writeJson(path.join(home, '.opencodereview/config.json'), { provider: vendorProvider, model,
      providers: { [vendorProvider]: { model } }, language: 'en', telemetry: { enabled: false } });
    const env = childEnvironment(home, provider, mode === 'run' ? key : null, model);
    const receipt = materialize(item, repo, env);
    prepared.push({ blindId, caseId: item.id, repo, home, ...receipt });
  }
  const plan = { schemaVersion: 1, createdAt: new Date().toISOString(), corpusSha256: corpusHash(corpus),
    provider, model, ocrVersion: version, executableSha256: sha(fs.readFileSync(executable)),
    settings, delayMs,
    reuseNative: reuseRun ? { runId: reuseRun.id, runSha256: sha(reuseRun), selectedResults: reused.size } : null,
    reuseVendor: reuseVendor ? { runId: reuseVendor.id, runSha256: sha(reuseVendor), selectedResults: reusedVendor.size } : null,
    mapping: prepared };
  writeJson(path.join(directory, 'plan.private.json'), plan);
  if (mode === 'prepare') { console.log(`Prepared ${prepared.length} isolated blinded repositories; no AI requests sent.`); return; }
  let commit = null; try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* Metadata only. */ }
  const common = { schemaVersion: 1, startedAt: new Date().toISOString(), corpusSha256: corpusHash(corpus), gitCommit: commit,
    implementationSha256: implementation, lockfileSha256: sha(fs.readFileSync(path.join(root, 'package-lock.json'))), runtime: process.version,
    seed: 'alibaba-pilot-v1', repetitions: 1, plannedCases: ids, model, pricing: null, results: [] };
  const native = { ...common, id: crypto.randomUUID(), mode: 'live', provider, timingScope: 'review-core', scope: 'Production group planner, frozen context and offline security probes; no GitHub fetching, durable DB steps or posting.', results: [] };
  const vendor = { ...common, id: crypto.randomUUID(), mode: 'external', provider: `Alibaba Open Code Review ${pilot.ocrVersion}`, vendorVersion: version,
    timingScope: 'cli-review', scope: 'Official pinned CLI on isolated identical source trees, default built-in rules/filtering, low effort, one concurrent subtask.', results: [] };
  fs.mkdirSync(path.join(directory, 'pullpilot')); fs.mkdirSync(path.join(directory, 'alibaba'));
  const checkpoint = () => { writeJson(path.join(directory, 'pullpilot/run.json'), native); writeJson(path.join(directory, 'alibaba/run.json'), vendor); };
  checkpoint();
  for (const [index, item] of selected.entries()) {
    const newPair = !reused.has(item.id) || !reusedVendor.has(item.id);
    if (newPair && delayMs) {
      console.log(`Pacing new case for ${delayMs}ms; saved failed requests will not be replayed.`);
      let remaining = delayMs;
      while (remaining > 0) { const slice = Math.min(remaining, 30000); await new Promise(resolve => setTimeout(resolve, slice)); remaining -= slice; }
    }
    const fixture = prepared[index], evidence = path.join(directory, 'attempts', fixture.blindId);
    fs.mkdirSync(evidence, { recursive: true });
    const env = childEnvironment(fixture.home, provider, key, model);
    for (const side of ['pullpilot', 'alibaba']) {
      const started = { side, startedAt: new Date().toISOString(), state: 'STARTED', inputSha256: fixture.inputSha256 };
      writeJson(path.join(evidence, `${side}-receipt.json`), started);
      let result;
      if (side === 'pullpilot' && reused.has(item.id)) {
        result = { ...reused.get(item.id), sourceReceipt: { runId: reuseRun.id, runSha256: sha(reuseRun) } };
        native.results.push(result);
      } else if (side === 'pullpilot') {
        const output = path.join(evidence, 'native');
        const processResult = await execute(process.execPath, [path.join(__dirname, 'run.cjs'), '--mode', 'live', '--strategy', 'grouped', '--provider', provider,
          '--corpus', corpusPath, '--case', item.id, '--timeout-ms', String(timeoutMs), '--max-failures', '1', '--out', output], { cwd: root, env }, timeoutMs + 10000);
        fs.writeFileSync(path.join(evidence, 'pullpilot.log'), clean(processResult.stdout + '\n' + processResult.stderr));
        const runFile = path.join(output, 'run.json');
        const saved = fs.existsSync(runFile) ? read(runFile).results[0] : null;
        result = saved || { caseId: item.id, repetition: 1, inputSha256: fixture.inputSha256, status: processResult.error === 'process-timeout' ? 'timeout' : 'error',
          error: processResult.error || 'native-result-unavailable', durationMs: processResult.durationMs, findings: [], usage: [], costUsd: null };
        if (result.inputSha256 !== fixture.inputSha256) throw benchmarkError('Native input receipt mismatch');
        if (processResult.exitCode !== 0 && result.status === 'ok') { result.status = 'error'; result.error = 'native-process-failed'; }
        native.results.push(result);
      } else if (side === 'alibaba' && reusedVendor.has(item.id)) {
        result = { ...reusedVendor.get(item.id), sourceReceipt: { runId: reuseVendor.id, runSha256: sha(reuseVendor) } };
        vendor.results.push(result);
      } else {
        const output = path.join(evidence, 'ocr.json');
        const processResult = await execute(executable, ['review', '--repo', fixture.repo, '--from', fixture.baseSha, '--to', fixture.headSha,
          '--provider', vendorProvider, '--model', model, '--format', 'json', '--audience', 'agent', '--output', output,
          '--background-file', path.join(fixture.repo, 'docs/review-contract.md'), '--effort', pilot.effort,
          '--concurrency', '1', '--timeout', '2', '--max-tokens-budget', String(pilot.maxTokensBudget)], { cwd: fixture.repo, env }, timeoutMs);
        fs.writeFileSync(path.join(evidence, 'alibaba.log'), clean(processResult.stdout + '\n' + processResult.stderr));
        result = { caseId: item.id, repetition: 1, inputSha256: fixture.inputSha256,
          sourceTreesSha256: fixture.sourceTreesSha256, durationMs: processResult.durationMs,
          status: processResult.error === 'process-timeout' ? 'timeout' : 'error', error: processResult.error || 'ocr-result-unavailable', findings: [], usage: [], costUsd: null };
        if (fs.existsSync(output)) {
          const text = clean(fs.readFileSync(output, 'utf8')); fs.writeFileSync(output, text);
          try { Object.assign(result, normalizeOcr(JSON.parse(text), { exitCode: processResult.exitCode,
            expectedPaths: item.files.map(file => file.path), model, provider: vendorProvider,
            expectedBase: fixture.baseSha, expectedHead: fixture.headSha })); }
          catch { result.error = 'ocr-invalid-output'; }
        }
        if (processResult.error) { result.status = processResult.error === 'process-timeout' ? 'timeout' : 'error'; result.error = processResult.error; }
        vendor.results.push(result);
      }
      writeJson(path.join(evidence, `${side}-receipt.json`), { ...started, state: 'RECORDED', finishedAt: new Date().toISOString(), status: result.status });
      checkpoint(); console.log(`${index + 1}/${selected.length} ${side}: ${result.status}, ${result.findings.length} finding(s)`);
    }
    // Previously recorded failures remain failures in the aggregate. An explicit
    // continuation may move on to new cases without retrying those failed calls.
    if (newPair && (native.results.at(-1).status !== 'ok' || vendor.results.at(-1).status !== 'ok')) {
      native.stopReason = vendor.stopReason = 'first-pair-with-failure'; break;
    }
  }
  native.finishedAt = vendor.finishedAt = new Date().toISOString(); checkpoint();
  report(directory, corpus);
  console.log(`Saved ${directory}`);
  if (native.results.some(r => r.status !== 'ok') || vendor.results.some(r => r.status !== 'ok')) process.exitCode = 2;
}
if (require.main === module) main().catch(error => { console.error(error.safe ? error.message : 'Alibaba benchmark could not complete. Check configuration, the pinned CLI digest and saved local receipts; no paid attempt is automatically replayed.'); process.exitCode = 1; });
module.exports = { cliArgs, childEnvironment, execute, comparisonMarkdown, report, validateNativeReuse, validateVendorReuse };
