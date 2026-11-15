'use strict';
// One entry point for the Pull Pilot vs Alibaba Open Code Review comparison on Claude, runnable on any PC.
//   node benchmarks/aacr/ocr-compare.cjs setup        one-time: tools, pinned Claude Code, AACR inputs (no model calls)
//   node benchmarks/aacr/ocr-compare.cjs run          review in small batches until done or usage reaches --stop-at
//   node benchmarks/aacr/ocr-compare.cjs score        compare on the PRs both tools completed
//   node benchmarks/aacr/ocr-compare.cjs usage        show current Claude usage (one tiny request)
// Progress lives in the committed state folder, so commit and push it after each run to carry on elsewhere.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { probe } = require('./claude-usage.cjs');

const root = path.resolve(__dirname, '../..');
const MODEL = 'claude-sonnet-5-5';
const CLAUDE_VERSION = '2.1.322';
const TOTAL = 106;
const EVAL = path.join(root, 'benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114');
const STATE = path.join(EVAL, 'state');
const PP_STATE = path.join(STATE, 'pullpilot-claude-run.json');
const OCR_STATE = path.join(STATE, 'ocr-claude-run.json');
const LOCK = path.join(root, 'benchmarks/aacr/prepared-lock.v1.json');
const STORE = path.join(root, '.benchmark-datasets/aacr');
const TOOLS = path.join(root, '.benchmark-runs/alibaba-tools');
const PRIVATE_CLAUDE = path.join(root, '.benchmark-runs/claude-cli');
const OCR_RELEASE = 'https://github.com/alibaba/open-code-review/releases/download/v1.13.3/';
// Official v1.13.3 release checksums (sha256sum.txt published with the release).
const OCR_ASSETS = {
  'win32-x64': ['opencodereview-windows-amd64.exe', '09bf6d1b8a24859fcc88f7bab1576a290a074f147655b860be4e766b568c3809'],
  'win32-arm64': ['opencodereview-windows-arm64.exe', 'd9f5b40f36df5eb1e1c7ba6188a1a68c080bc43742c6043f5d9a8bcdf830f48c'],
  'darwin-x64': ['opencodereview-darwin-amd64', '093d0a402aff9715c31c02903268fb73880f8a9350cc2a5813a939ee186e5545'],
  'darwin-arm64': ['opencodereview-darwin-arm64', 'fa9b8530c0a35e6106a9ab2e81c21d98ef26d3f31c1f39ad3ef4c2528047c4f4'],
  'linux-x64': ['opencodereview-linux-amd64', '843be0e56fdff0a5ca6f86c5866f942d6a372dff1c0ca19e7893d72495abf45c'],
  'linux-arm64': ['opencodereview-linux-arm64', 'd9934312a629438d7517a250c8cb739b96282c8e7d04fc75e5b2e5931807318c'],
};
const OCR_COMMAND = ['https://raw.githubusercontent.com/alibaba/open-code-review/v1.13.3/plugins/open-code-review/claude-code/commands/delegate-review.md',
  '771a285166783f879e27610abb175c70e6065335b44c22e0fbd248b421b8734a'];

const exe = name => process.platform === 'win32' ? name + '.exe' : name;
const ocrPath = () => path.join(TOOLS, 'bin', exe('ocr'));
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const log = m => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
const node = (args, opts = {}) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', ...opts });
const npm = args => spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

async function download(url, file, expected) {
  if (fs.existsSync(file) && sha256(fs.readFileSync(file)) === expected) return log(`ok      ${path.relative(root, file)}`);
  log(`fetch   ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw Error(`Download failed (${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha256(buf) !== expected) throw Error(`Checksum mismatch for ${url}; refusing to use it`);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf); fs.chmodSync(file, 0o755);
  log(`saved   ${path.relative(root, file)} (checksum verified)`);
}

const versionOf = bin => { try { return execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 20000, windowsHide: true }).trim(); } catch { return null; } };

/** A Claude Code binary at exactly CLAUDE_VERSION: --claude, the private install, PATH/npm, or a VS Code extension copy. */
function findClaude(explicit) {
  const ext = path.join(os.homedir(), '.vscode', 'extensions');
  const fromVsCode = fs.existsSync(ext) ? fs.readdirSync(ext).filter(d => d.startsWith(`anthropic.claude-code-${CLAUDE_VERSION}`))
    .map(d => path.join(ext, d, 'resources', 'native-binary', exe('claude'))) : [];
  const candidates = [explicit, path.join(PRIVATE_CLAUDE, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', exe('claude')),
    require('./claude-client.cjs').findBinary(), ...fromVsCode].filter(Boolean);
  return candidates.find(c => fs.existsSync(c) && versionOf(c)?.startsWith(CLAUDE_VERSION + ' ')) ?? null;
}

/** Windows: the workspace builder needs `sh`; add Git for Windows' usr/bin when launched from PowerShell or cmd. */
function ensureShell() {
  if (process.platform !== 'win32' || spawnSync('sh', ['-c', 'exit 0']).status === 0) return;
  const git = execFileSync('where', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0];
  const bin = path.join(path.dirname(path.dirname(git)), 'usr', 'bin');
  if (!fs.existsSync(path.join(bin, 'sh.exe'))) throw Error('Git Bash (sh.exe) not found; install Git for Windows');
  process.env.PATH = bin + path.delimiter + process.env.PATH;
}

async function setup(o) {
  if (!fs.existsSync(path.join(root, 'node_modules'))) { log('installing npm dependencies'); if (npm(['ci']).status) throw Error('npm ci failed'); }
  try { require('../run.cjs').ensureBuilt(); } catch {
    log('building the backend'); if (npm(['run', 'build', '--workspace=apps/backend']).status) throw Error('Backend build failed');
  }
  const asset = OCR_ASSETS[`${process.platform}-${process.arch}`];
  if (!asset) throw Error(`No OCR v1.13.3 build for ${process.platform}-${process.arch}`);
  await download(OCR_RELEASE + asset[0], ocrPath(), asset[1]);
  await download(OCR_COMMAND[0], path.join(TOOLS, 'delegate-review.md'), OCR_COMMAND[1]);

  let claude = findClaude(o.claude);
  if (!claude) {
    log(`installing Claude Code ${CLAUDE_VERSION} privately in .benchmark-runs/claude-cli (your normal install is untouched)`);
    if (npm(['install', '--prefix', PRIVATE_CLAUDE, '--no-save', `@anthropic-ai/claude-code@${CLAUDE_VERSION}`]).status) throw Error('Claude Code install failed');
    claude = findClaude();
    if (!claude) throw Error(`Claude Code ${CLAUDE_VERSION} still not found; pass --claude <path>`);
  }
  log(`ok      Claude Code ${CLAUDE_VERSION}: ${claude}`);
  try { await require('./claude-client.cjs').preflight(claude); log('ok      signed in with a Claude subscription'); }
  catch { log(`ACTION  sign in first: "${claude}" auth login   (choose your Claude subscription account)`); }

  ensureShell();
  if (!fs.existsSync(path.join(STORE, 'dataset.json'))) { log('importing the AACR-Bench dataset'); if (node(['benchmarks/aacr/dataset.cjs']).status) throw Error('AACR import failed'); }
  const lock = read(LOCK);
  const frozen = () => { const f = path.join(STORE, 'preparation.json'); return fs.existsSync(f) ? read(f).cases.filter(c => c.status === 'FROZEN') : []; };
  const missing = lock.cases.filter(c => !frozen().some(f => f.id === c.id && f.snapshotSha256 === c.snapshotSha256));
  if (missing.length) log(`preparing ${missing.length} of ${lock.cases.length} PR inputs from public GitHub (resumable; large repos take a while)`);
  for (const [i, c] of missing.entries()) {
    log(`prepare ${i + 1}/${missing.length} ${c.repository} #${c.prNumber}`);
    node(['benchmarks/aacr/prepare.cjs', '--case', c.id, '--limit', '1', '--concurrency', '1']);
  }
  const storeLock = path.join(STORE, 'lock.json');
  const same = fs.existsSync(storeLock) && sha256(fs.readFileSync(storeLock)) === sha256(fs.readFileSync(LOCK));
  const still = lock.cases.filter(c => !frozen().some(f => f.id === c.id && f.snapshotSha256 === c.snapshotSha256));
  if (!same || still.length) throw Error(`Inputs differ from prepared-lock.v1.json (${still.length} PRs not reproduced: ${still.map(c => c.id).join(', ')}). Re-run setup to retry.`);
  log('ok      all 106 PR inputs match prepared-lock.v1.json');
  log('Setup complete. Next: node benchmarks/aacr/ocr-compare.cjs run');
}

const results = file => fs.existsSync(file) ? read(file).results : [];
const ppPlanned = () => fs.existsSync(PP_STATE) ? read(PP_STATE).planned.length : 0;

/** One Pull Pilot batch: continue the committed chain into a fresh folder, then save it back only if it ended cleanly. */
function pullPilotBatch(claude, size) {
  const before = new Set(results(PP_STATE).map(r => `${r.caseId}:${r.status}:${r.reason}`));
  const target = Math.min(TOTAL, ppPlanned() + size), out = path.join(root, '.benchmark-runs/ocr-compare', `pp-${Date.now()}`);
  const args = ['benchmarks/aacr/claude.cjs', '--mode', 'live', '--model', MODEL, '--max-cases', String(target), '--max-sessions', '1000',
    '--claude', claude, '--verify-findings', 'true', '--out', out, ...(fs.existsSync(PP_STATE) ? ['--continue-from', PP_STATE] : [])];
  log(`Pull Pilot: PRs up to ${target} of ${TOTAL}`);
  node(args, { stdio: ['ignore', 'ignore', 'inherit'] });
  const file = path.join(out, 'claude-run.json');
  if (!fs.existsSync(file)) throw Error('Pull Pilot batch produced no run file; see the error above');
  const run = read(file);
  if (run.results.some(r => r.status === 'STARTED')) throw Error(`Pull Pilot batch was interrupted; kept the previous state. Partial folder: ${out}`);
  fs.mkdirSync(STATE, { recursive: true }); fs.copyFileSync(file, PP_STATE);
  // Only a limit hit in this batch counts; older failures stay in the file.
  const hit = run.results.some(r => /PLAN_LIMIT/.test(r.reason ?? '') && !before.has(`${r.caseId}:${r.status}:${r.reason}`));
  return { limit: hit || /PLAN_LIMIT/.test(run.stopReason ?? ''), done: run.planned.length >= TOTAL && !run.results.some(r => r.status === 'PENDING') };
}

function ocrBatch(claude, size, retryFailed = false) {
  const target = Math.min(TOTAL, results(OCR_STATE).length + size);
  log(`Alibaba OCR: PRs up to ${target} of ${TOTAL}${retryFailed ? ' (retrying failures)' : ''}`);
  node(['benchmarks/aacr/ocr-delegate-claude.cjs', '--lock', LOCK, '--max-cases', String(retryFailed ? TOTAL : target), '--model', MODEL,
    '--claude', claude, '--ocr-bin', path.dirname(ocrPath()), '--out', STATE, '--retry-failed', String(retryFailed),
    '--prepared-store', STORE, '--work', path.join(root, '.benchmark-runs', 'w')]); // short path: Windows 260-char limit
  const run = read(OCR_STATE);
  return { limit: run.stopReason === 'CLAUDE_CODE_PLAN_LIMIT', done: run.results.length >= TOTAL };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** When the usage window that blocks us resets: the weekly one if it is the full one, else the 5-hour one. */
function resetTime(u) {
  const weekly = (u.week ?? 0) >= (u.fiveHour ?? 0) && (u.week ?? 0) >= 0.98;
  const at = Date.parse((weekly ? u.weekResetsAt : u.resetsAt) ?? '');
  return Number.isFinite(at) ? at : Date.now() + 30 * 60000;
}

/** Windows: keep the PC from sleeping while this process runs (reverts automatically when it exits). */
function keepAwake() {
  if (process.platform !== 'win32') return null;
  const ps = `$t=Add-Type -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);' -Name P -Namespace W -PassThru;`
    + `while(Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue){$t::SetThreadExecutionState(0x80000001)|Out-Null;Start-Sleep 60}`;
  return require('node:child_process').spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore', windowsHide: true });
}

/** Commits only the evaluation folder to the benchmark branch and pushes it, so another PC can continue. */
function saveProgress(push) {
  if (!push) return;
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim() !== 'benchmark/ocr-vs-pullpilot-claude') return log('Not on the benchmark branch; progress not pushed');
  git(['add', '--', EVAL]);
  if (git(['diff', '--cached', '--quiet', '--', EVAL]).status === 0) return;
  const done = n => results(n).filter(r => r.status === 'COMPLETE').length;
  git(['commit', '-q', '-m', `bench(ocr-compare): progress, Pull Pilot ${done(PP_STATE)} / OCR ${done(OCR_STATE)} PRs complete\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, '--', EVAL]);
  const p = git(['push', '-q']);
  log(p.status ? `push failed: ${p.stderr.trim()}` : 'progress committed and pushed');
}

async function runAll(o) {
  const claude = findClaude(o.claude);
  if (!claude) throw Error(`Claude Code ${CLAUDE_VERSION} not found; run setup first`);
  if (!fs.existsSync(ocrPath())) throw Error('OCR not installed; run setup first');
  ensureShell();
  const stopAt = Number(o['stop-at'] ?? 0.95), size = Number(o.batch ?? 2);
  const wait = o['wait-for-reset'] === 'true', push = o.push === 'true', awake = wait ? keepAwake() : null;
  // --this-week-only: never use the next weekly allowance. No new batch starts within 20 minutes of the weekly reset.
  let deadline = Infinity, why = 'all PRs attempted', last = null, transient = 0;
  const pastDeadline = () => Date.now() >= deadline - 20 * 60000;
  try {
    for (let ppDone = false, ocrDone = false; ;) {
      if (pastDeadline()) { why = 'weekly reset reached (this week only)'; log(`Weekly reset is near (${new Date(deadline).toLocaleString()}); stopping for good as asked`); break; }
      const u = probe(claude); if (!u.error) last = u;
      if (o['this-week-only'] === 'true' && deadline === Infinity && u.weekResetsAt) {
        deadline = Date.parse(u.weekResetsAt); log(`This week's allowance only: stopping before ${new Date(deadline).toLocaleString()}`);
      }
      if (u.error) {
        if (!wait) { why = 'could not read Claude usage'; log(`Could not read Claude usage (${u.error}); stopping to be safe`); break; }
        log(`Could not read Claude usage (${u.error}); checking again in 15 minutes`); await sleep(15 * 60000); continue;
      }
      log(`Claude usage: 5-hour ${Math.round(u.fiveHour * 100)}%, weekly ${Math.round(u.week * 100)}%`);
      let blocked = u.used >= stopAt || u.status === 'rejected';
      if (!blocked) {
        if (!ocrDone) { const r = ocrBatch(claude, size); ocrDone = r.done; blocked ||= r.limit; }
        if (!ppDone && !blocked && !pastDeadline()) { const r = pullPilotBatch(claude, size); ppDone = r.done; blocked ||= r.limit; }
        if (ppDone && ocrDone) { log('Both tools have attempted all PRs'); break; }
        if (!blocked) transient = 0;
      }
      if (blocked) {
        // A runner can report a "limit" from a transient rate-limit error while the account still has room.
        // Trust the account's own reading: if it is below the stop point, retry after 5 minutes (up to 3 times in a row).
        const check = probe(claude);
        if (wait && !check.error && check.status !== 'rejected' && check.used < stopAt && ++transient <= 3) {
          log(`A runner reported a limit, but usage is ${Math.round(check.used * 100)}%; retrying in 5 minutes (${transient}/3)`);
          await sleep(5 * 60000); continue;
        }
        transient = 0;
        score('paused: Claude usage limit', last); saveProgress(push);
        if (!wait) { why = 'Claude usage limit'; log(`Usage limit reached; stopping cleanly. 5-hour window resets ${new Date(resetTime(u)).toLocaleString()}`); break; }
        const latest = probe(claude), at = resetTime(latest.error ? u : latest) + 3 * 60000;
        if (at >= deadline - 20 * 60000) { why = 'usage limit reached and the next reset is in the new week (this week only)'; log('The next usage reset is in the new week; stopping for good as asked'); break; }
        log(`Usage limit reached; waiting until ${new Date(at).toLocaleString()} to continue`);
        while (Date.now() < at) await sleep(Math.min(10 * 60000, at - Date.now()));
      }
    }
    score(`stopped: ${why}`, last); saveProgress(push);
  } finally { awake?.kill(); }
}

/** Plain-language report of everything measured so far, written next to score.json. */
function writeReport(v, why, usage) {
  const { score: locScore } = require('./location-score.cjs');
  const dataset = read(path.join(STORE, 'dataset.json')), instances = new Map(dataset.instances.map(i => [i.id, i]));
  const own = file => locScore(results(file).filter(r => r.status === 'COMPLETE').map(r => ({ caseId: r.caseId, findings: r.findings ?? [] })), instances);
  const ppAll = own(PP_STATE), ocrAll = own(OCR_STATE);
  const f = b => `${b.found} of ${b.total}`, pct = b => b.total ? ` (${Math.round(b.found / b.total * 100)}%)` : '';
  const k = n => `${Math.round(n / 1000)}k`;
  const failures = (file, label) => results(file).filter(r => r.status !== 'COMPLETE').map(r => `| ${label} | ${r.caseId.split('@')[0].replace('__', '/')} | ${r.reason ?? r.status} |`);
  const lead = (a, b) => a === b ? 'tie' : a > b ? 'Pull Pilot' : 'Alibaba OCR';
  const lines = [
    '# Pull Pilot vs Alibaba Open Code Review: run report', '',
    `Written ${new Date().toLocaleString()} (${new Date().toISOString()}). Why it stopped: **${why}**.`, '',
    `Model \`${MODEL}\` through Claude Code ${CLAUDE_VERSION} on both sides. Scored by location (same file, within 3 lines);`,
    'no AI or human judging. See [README.md](README.md) for the setup and limits.', '',
    '## Progress', '',
    '| | Pull Pilot | Alibaba OCR |', '| --- | --- | --- |',
    `| PRs completed (of ${TOTAL}) | ${v.completedPRs.pullPilot} | ${v.completedPRs.ocr} |`,
    `| PRs completed by both | ${v.completedPRs.both} | ${v.completedPRs.both} |`,
    `| PRs failed | ${v.failed.pullPilot.length} | ${v.failed.ocr.length} |`, '',
    `## Head to head, on the ${v.completedPRs.both} PRs both completed`, '',
    '| | Pull Pilot | Alibaba OCR | Ahead |', '| --- | --- | --- | --- |',
    `| Known defects located | ${f(v.pullPilot.defects)}${pct(v.pullPilot.defects)} | ${f(v.ocr.defects)}${pct(v.ocr.defects)} | ${lead(v.pullPilot.defects.found, v.ocr.defects.found)} |`,
    `| Security defects located | ${f(v.pullPilot.security)} | ${f(v.ocr.security)} | ${lead(v.pullPilot.security.found, v.ocr.security.found)} |`,
    `| Human-written defects located | ${f(v.pullPilot.humanDefects)} | ${f(v.ocr.humanDefects)} | ${lead(v.pullPilot.humanDefects.found, v.ocr.humanDefects.found)} |`,
    `| All reference comments located | ${f(v.pullPilot.all)} | ${f(v.ocr.all)} | ${lead(v.pullPilot.all.found, v.ocr.all.found)} |`,
    `| Findings made | ${v.pullPilot.findings} | ${v.ocr.findings} | |`,
    `| Findings on a known issue | ${v.pullPilot.findingsLocatingAReference} | ${v.ocr.findingsLocatingAReference} | |`,
    `| Silent reviews (no findings) | ${v.pullPilot.silentReviews} | ${v.ocr.silentReviews} | |`,
    `| Input / output tokens | ${k(v.pullPilot.tokensOnCommonPRs.inputTokens)} / ${k(v.pullPilot.tokensOnCommonPRs.outputTokens)} | ${k(v.ocr.tokensOnCommonPRs.inputTokens)} / ${k(v.ocr.tokensOnCommonPRs.outputTokens)} | ${lead(v.ocr.tokensOnCommonPRs.inputTokens, v.pullPilot.tokensOnCommonPRs.inputTokens) === 'Pull Pilot' ? 'Pull Pilot (fewer)' : 'Alibaba OCR (fewer)'} |`,
    `| Known issues only this tool located | ${v.referencesLocated.onlyPullPilot} | ${v.referencesLocated.onlyOcr} | |`,
    `| Known issues both located | ${v.referencesLocated.both} | ${v.referencesLocated.both} | |`, '',
    '## Each tool on all PRs it completed', '',
    '| | Pull Pilot | Alibaba OCR |', '| --- | --- | --- |',
    `| PRs | ${ppAll.reviews} | ${ocrAll.reviews} |`,
    `| Known defects located | ${f(ppAll.defects)}${pct(ppAll.defects)} | ${f(ocrAll.defects)}${pct(ocrAll.defects)} |`,
    `| Security defects located | ${f(ppAll.security)} | ${f(ocrAll.security)} |`,
    `| Findings / on a known issue | ${ppAll.findings} / ${ppAll.findingsLocatingAReference} | ${ocrAll.findings} / ${ocrAll.findingsLocatingAReference} |`, '',
    '## Failed PRs', '', '| Tool | PR | Reason |', '| --- | --- | --- |',
    ...failures(PP_STATE, 'Pull Pilot'), ...failures(OCR_STATE, 'Alibaba OCR'), '',
    '## Claude usage at the end', '',
    usage && !usage.error ? `5-hour window ${Math.round(usage.fiveHour * 100)}%, weekly ${Math.round(usage.week * 100)}%. Paid extra usage: ${usage.overage ? 'in use' : 'not used'}.` : 'Not available.', '',
    '## How to read this', '',
    `- With ${v.completedPRs.both} shared PRs, ${v.completedPRs.both < 30 ? 'differences are not reliable yet; treat this as a progress check' : 'differences of a few defects can still be noise'}.`,
    '- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.',
    '- Alibaba OCR explores the repository with tools; Pull Pilot receives prepared context. Unchanged files over 64 KB are absent from OCR\'s local workspaces.',
    '- Not comparable with the earlier `gpt-6.1-sol` results (72 of 441); different model.', '',
    'Continue later: `npm run benchmark:ocr-compare -- run` (see README).', ''];
  fs.writeFileSync(path.join(EVAL, 'REPORT.md'), lines.join('\n'));
  log('report written: benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114/REPORT.md');
}

function score(why = 'manual score', usage = null) {
  if (!fs.existsSync(PP_STATE) || !fs.existsSync(OCR_STATE)) return log('Nothing to score yet');
  const { report } = require('./ocr-claude-score.cjs');
  const v = report({ pullPilotRun: read(PP_STATE), ocrRun: read(OCR_STATE), dataset: read(path.join(STORE, 'dataset.json')) });
  writeJson(path.join(EVAL, 'score.json'), v);
  writeReport(v, why, usage);
  const f = b => `${b.found} of ${b.total}`, t = x => `${Math.round(x.inputTokens / 1000)}k`;
  console.log(`\nPRs completed: Pull Pilot ${v.completedPRs.pullPilot}, Alibaba OCR ${v.completedPRs.ocr}, both ${v.completedPRs.both} (of ${TOTAL})\n`);
  console.table({
    'Defects located': { 'Pull Pilot': f(v.pullPilot.defects), 'Alibaba OCR': f(v.ocr.defects) },
    'Security located': { 'Pull Pilot': f(v.pullPilot.security), 'Alibaba OCR': f(v.ocr.security) },
    'Findings': { 'Pull Pilot': v.pullPilot.findings, 'Alibaba OCR': v.ocr.findings },
    'Findings on a reference': { 'Pull Pilot': v.pullPilot.findingsLocatingAReference, 'Alibaba OCR': v.ocr.findingsLocatingAReference },
    'Silent reviews': { 'Pull Pilot': v.pullPilot.silentReviews, 'Alibaba OCR': v.ocr.silentReviews },
    'Input tokens': { 'Pull Pilot': t(v.pullPilot.tokensOnCommonPRs), 'Alibaba OCR': t(v.ocr.tokensOnCommonPRs) },
    'References only this tool located': { 'Pull Pilot': v.referencesLocated.onlyPullPilot, 'Alibaba OCR': v.referencesLocated.onlyOcr },
  });
  console.log('Scored on the PRs both completed; location proxy (same file, within 3 lines), no AI or human judging.');
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const o = cliArgs(rest, ['claude', 'stop-at', 'batch', 'wait-for-reset', 'push', 'this-week-only']);
  if (command === 'setup') return setup(o);
  if (command === 'run') return runAll(o);
  if (command === 'retry-failed') { const c = findClaude(o.claude); ensureShell(); ocrBatch(c, TOTAL, true); return score(); }
  if (command === 'score') return score();
  if (command === 'usage') { const c = findClaude(o.claude); if (!c) throw Error('Claude Code not found; run setup'); return console.log(probe(c)); }
  console.log('Usage: node benchmarks/aacr/ocr-compare.cjs setup | run [--stop-at 0.95] [--batch 2] [--wait-for-reset true] [--push true] | score | usage | retry-failed  [--claude <path>]');
}
if (require.main === module) main().catch(error => { console.error(`\nStopped: ${error.message}`); process.exitCode = 1; });
module.exports = { OCR_ASSETS, OCR_COMMAND, CLAUDE_VERSION, MODEL, findClaude };
