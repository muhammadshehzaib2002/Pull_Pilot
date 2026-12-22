'use strict';

const fs = require('node:fs');
const path = require('node:path');
const config = require('./config.cjs');
const git = require('./git.cjs');
const engine = require('./engine.cjs');
const delegate = require('./delegate.cjs');
const scan = require('./scan.cjs');
const discovery = require('./discovery.cjs');
const ledger = require('./ledger.cjs');
const coverage = require('./coverage.cjs');
const { formatText, formatJson } = require('./format.cjs');
const reports = require('./reports.cjs');
const checks = require('./checks.cjs');
const prove = require('./prove.cjs');
const proveContainer = require('./prove-container.cjs');
const agents = require('./agents.cjs');
const safety = require('./safety.cjs');
const consent = require('./consent.cjs');
const hook = require('./hook.cjs');
const skeptic = require('./skeptic.cjs');
const history = require('./history.cjs');
const delegateRun = require('./delegate-finish.cjs');
const callgraph = require('./callgraph.cjs');
const { version } = require('../package.json');

const HELP = `pullpilot ${version} — Pull Pilot code review on your machine

Usage:
  pullpilot agents install claude|codex|copilot|gemini|windsurf|cursor|cline|all [--dry-run] [--force]
  pullpilot delegate review [target] [--group <id>] [--min-confidence <0-1>] [--json|--markdown]  review with your agent, no provider key (adds a skeptic checklist)
  pullpilot delegate submit --file <findings.json|-> [--json]  hand your agent's findings (each with a skeptic verdict) to the CLI
  pullpilot delegate finish [--fail-on <severity>] [--fail-on-second-look] [--hide-second-look] [--allow-incomplete] [--json]  close the run; refuses (exit 4) while a group is unmarked/stale or a finding lacks a verdict
  pullpilot scan [path] [--group <id>] [--format text|json]  full-project audit with your coding agent
                                          (reads the checked-out branch; ask the user which branch first)
  pullpilot hook install|uninstall|status [--fail-on <severity>] [--timeout-seconds <n>] [--force] [--dry-run] [--yes]
                                          pre-commit review of staged changes; never blocks a commit because the tool broke
  pullpilot scan [path] --resume|--changed-only   only files not yet reviewed at their current content (pages past the file limit)
  pullpilot ledger status [path] [--json]  honest coverage: reviewed, stale, never-reviewed, skipped and excluded files
  pullpilot ledger mark <group> --reviewed|--skipped <reason>|--failed <reason> [--findings <n|path=n,...>]
                                          record a group your agent read (only groups scan --group handed out)
  pullpilot review [target] [--staged] [--fail-on low|medium|high|critical] [--fail-open] [--fast] [--yes] [--no-investigate] [--no-linters] [--format text|json] [--audience human|agent] [--timeout <minutes> | --timeout-seconds <n>]
                                          [--skeptic [--min-confidence <0-1>] [--hide-second-look] [--fail-on-second-look] [--max-skeptic-calls <n>]]  second hostile pass: score findings; doubtful ones go in a 'Worth a second look' list
                                          (runs the installed linters/SAST tools Pull Pilot supports; missing ones are skipped)
  pullpilot check [--staged|--all|target] [--fail-on <severity>] [--format text|json]  run .pullpilot/checks.yml rule checks (no model)
  pullpilot checks import <CLAUDE.md|rules.md>  print a draft checks.yml from bullet rules (no model)
  pullpilot review ... --prove [--only-proven | --prove-policy flag|hide-refuted|only-proven] [--prove-timeout <s>] [--prove-max <n>]
                                          (opt-in: runs model-written tests in a no-network temp copy; see docs/prove-findings.md)
                                          [--prove-sandbox auto|container|process|none] [--prove-pull]  run tests in a Docker container (default auto)
  pullpilot prove doctor [--json]         is Docker usable, which images exist, the exact docker pull commands
  pullpilot llm test
  pullpilot rules check <path> [--json]   inspect selection without calling a model
  pullpilot rules discover [--check] [--json]  conventions learned from docs, code and history
                                          (--check asks your provider to drop notes about how people work)
  pullpilot findings dismiss <id|path:line> --reason <why> [--category <c>]  never raise this finding again
  pullpilot findings list|restore <id>|history     dismissed findings, owner decisions, bug areas
  pullpilot findings accept "<decision>" [--area <glob>] | unaccept <id>   owner decisions the reviewer must not re-raise
  pullpilot context find <keyword>              find eligible context files (no model call)
  pullpilot context search <text> [--path <dir>] search source for your coding agent
  pullpilot context read <path> [--start-line N --end-line N]  read numbered source
  pullpilot context callers|tests|siblings <symbol>  JSON: who calls it, which tests use it, parallel copies
                                          (<symbol> is name, Class.method or path:name; TS/JS; no model call)
  pullpilot context graph [target]              the same facts for every symbol the diff changes
  pullpilot config set <key> <value>      keys: ${config.KEYS.join(', ')}  (use "-" to paste a secret)
  pullpilot config get|unset <key>
  pullpilot config show | path
  pullpilot delegate preview [target] [--format text|json|markdown]  legacy default: JSON
  pullpilot delegate diff [target] [-- <path>...]
  pullpilot delegate rules                review instructions for Claude Code / Codex / Cursor
  pullpilot delegate scan [path]          alias for full-project scan (no provider key)

Target (default: staged, unstaged and untracked changes):
  --commit, -c <ref>                      one commit against its parent
  --from <ref> --to <ref>                 changes on <to> since it branched from <from>
  --staged                                only what is in the Git index (git diff --cached); no unstaged or untracked files

Exit codes: 0 ok, 1 the tool failed, 2 bad usage, ${hook.EXIT_FINDINGS} --fail-on found a finding at or above that severity, ${delegateRun.EXIT_INCOMPLETE} delegate finish: review not complete.
Secret files (.env*, *.pem, *.key, id_rsa*, credentials*, ...) are never sent, and secret-like values are redacted
from the diff before review. The first provider review asks once before sending code (--yes allows it without a prompt).

Environment: PULLPILOT_PROVIDER, PULLPILOT_API_KEY, PULLPILOT_MODEL, PULLPILOT_OLLAMA_URL,
or the provider's own key variable (ANTHROPIC_API_KEY, OPENAI_API_KEY, ...).
PULLPILOT_API_KEY applies to cloud providers; authenticated Ollama uses OLLAMA_API_KEY
or an api_key saved while OLLAMA is selected.

context always prints JSON (--json is accepted).

Reports: --format text|json|markdown, or --json / --markdown.
  --output <directory> saves report.json and report.md (existing reports are refused).
  --json --markdown --output <directory> saves both and prints JSON.
  --progress / --no-progress controls preparation progress on stderr.
`;

class UsageError extends Error {}

const FLAGS = { '--commit': 'commit', '-c': 'commit', '--from': 'from', '--to': 'to', '--format': 'format', '--audience': 'audience', '--timeout': 'timeout', '--timeout-seconds': 'timeoutSeconds', '--fail-on': 'failOn', '--path': 'scanPath', '--group': 'group', '--start-line': 'startLine', '--end-line': 'endLine', '--output': 'output', '--checks-file': 'checksFile', '--reason': 'reason', '--category': 'category', '--area': 'area', '--min-confidence': 'minConfidence', '--max-skeptic-calls': 'maxSkepticCalls', '--skipped': 'skipped', '--failed': 'failed', '--findings': 'findings', '--run': 'run', '--prove-policy': 'provePolicy', '--prove-timeout': 'proveTimeout', '--prove-max': 'proveMax', '--file': 'file', '--prove-sandbox': 'proveSandbox' };

function parseArgs(argv) {
  const positional = [];
  const options = {};
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { paths.push(...argv.slice(i + 1)); break; }
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--version' || arg === '-v') { options.version = true; continue; }
    if (arg === '--investigate' || arg === '--no-investigate') { options.investigate = arg === '--investigate'; continue; }
    if (arg === '--no-linters') { options.linters = false; continue; }
    if (arg === '--no-checks') { options.ruleChecks = false; continue; }
    if (arg === '--all') { options.all = true; continue; }
    if (arg === '--check') { options.check = true; continue; }
    if (arg === '--staged') { options.staged = true; continue; }
    if (arg === '--fail-open') { options.failOpen = true; continue; }
    if (arg === '--fast') { options.fast = true; continue; }
    if (arg === '--allow-incomplete') { options.allowIncomplete = true; continue; }
    if (arg === '--yes' || arg === '-y') { options.yes = true; continue; }
    if (arg === '--skeptic') { options.skeptic = true; continue; }
    if (arg === '--show-hidden') { options.showHidden = true; continue; }
    if (arg === '--hide-second-look') { options.hideSecondLook = true; continue; }
    if (arg === '--fail-on-second-look') { options.failOnSecondLook = true; continue; }
    if (arg === '--resume' || arg === '--changed-only' || arg === '--reviewed') { options[{ '--resume': 'resume', '--changed-only': 'changedOnly', '--reviewed': 'reviewed' }[arg]] = true; continue; }
    if (arg === '--prove' || arg === '--only-proven' || arg === '--prove-allow-no-isolation' || arg === '--prove-pull') { options[{ '--prove': 'prove', '--only-proven': 'onlyProven', '--prove-allow-no-isolation': 'proveNoIsolation', '--prove-pull': 'provePull' }[arg]] = true; continue; }
    if (['--json', '--markdown', '--dry-run', '--force'].includes(arg)) { options[{ '--json': 'json', '--markdown': 'markdown', '--dry-run': 'dryRun', '--force': 'force' }[arg]] = true; continue; }
    if (arg === '--progress' || arg === '--no-progress') { options.progress = arg === '--progress'; continue; }
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    if (FLAGS[flag]) {
      const value = inline ?? argv[++i];
      if (value === undefined || value === '') throw new UsageError(`${flag} needs a value.`);
      options[FLAGS[flag]] = value;
      continue;
    }
    if (arg.startsWith('-') && arg !== '-') throw new UsageError(`Unknown option: ${arg}`);
    positional.push(arg);
  }
  return { positional, options, paths };
}

function readSecret(io) {
  return new Promise((resolve, reject) => {
    let data = '';
    if (io.stdin.isTTY) io.stderr.write('Paste the value, then press Enter: ');
    io.stdin.setEncoding('utf8');
    io.stdin.on('data', chunk => {
      data += chunk;
      if (io.stdin.isTTY && data.includes('\n')) { io.stdin.pause(); resolve(data.split('\n')[0].trim()); }
    });
    io.stdin.on('end', () => resolve(data.trim()));
    io.stdin.on('error', reject);
  });
}

async function runConfig(positional, io) {
  const [action, key, value] = positional;
  const env = io.env;
  if (action === 'path') { io.stdout.write(config.configPath(env) + '\n'); return 0; }
  if (action === 'show') {
    const settings = config.resolveSettings(env);
    io.stdout.write([
      `provider:   ${settings.provider || '(not set)'}`,
      `api_key:    ${config.mask(settings.apiKey)}${settings.keySource ? ` (from ${settings.keySource})` : ''}`,
      `model:      ${settings.model || '(provider default)'}`,
      `ollama_url: ${settings.ollamaUrl || '(default)'}`,
      `file:       ${config.configPath(env)}`,
    ].join('\n') + '\n');
    return 0;
  }
  if (action === 'get') {
    if (!key) throw new UsageError('Usage: pullpilot config get <key>');
    if (!config.KEYS.includes(key)) throw new UsageError(`Unknown key "${key}".`);
    const saved = config.readConfig(env)[key];
    io.stdout.write((key === 'api_key' ? config.mask(saved) : saved ?? '(not set)') + '\n');
    return 0;
  }
  if (action === 'unset') {
    if (!key) throw new UsageError('Usage: pullpilot config unset <key>');
    config.unsetValue(key, env);
    io.stdout.write(`Removed ${key}.\n`);
    return 0;
  }
  if (action === 'set') {
    if (!key || value === undefined) throw new UsageError('Usage: pullpilot config set <key> <value>');
    const resolved = value === '-' ? await readSecret(io) : value;
    const stored = config.setValue(key, resolved, env);
    io.stdout.write(`Saved ${key}: ${key === 'api_key' ? config.mask(stored) : stored}\n`);
    return 0;
  }
  throw new UsageError('Usage: pullpilot config set|get|unset|show|path');
}

function prepare(io) {
  const backend = (io.loadBackend || engine.loadBackend)(io.env);
  const root = git.repoRoot(io.cwd);
  const { config: aiprConfig, source: rulesFile } = engine.loadRepoConfig(root, backend);
  return { backend, root, aiprConfig, rulesFile };
}

function buildProvider(io, backend) {
  const settings = config.resolveSettings(io.env);
  const provider = io.createProvider ? io.createProvider(settings) : engine.createProvider(settings, backend, io.env);
  return { settings, provider, model: engine.modelLabel(settings, io.env) };
}

function reportSetup(options, io, fallback = 'text') {
  let format;
  try { format = reports.outputFormat(options, fallback); } catch (e) { throw new UsageError(e.message); }
  return { format, output: reports.prepareOutput(options, io.cwd) };
}
function progressFor(options, format, io) {
  if (!(options.progress ?? (format === 'text' && io.stderr.isTTY))) return () => {};
  return event => io.stderr.write(`• ${typeof event === 'string' ? event : event.phase + (event.total !== undefined ? `: ${event.processed}/${event.total}` : '')}\n`);
}

/** Reads a changed file as the reviewed revision has it: the working tree, the commit, or the range's end. */
function revisionReader(root, collected, withList = false) {
  const revision = collected.mode === 'commit' ? collected.commit : collected.mode === 'range' ? collected.to : null;
  const read = async relative => {
    if (collected.mode === 'staged') { try { return git.git(['show', `:${relative}`], root); } catch { return null; } }
    if (!revision) return scan.readSource(root, relative).content ?? null;
    try { return git.git(['show', `${revision}:${relative}`], root); } catch { return null; }
  };
  // Optional sibling listing (used by --prove for Python/Go, which have no import to follow).
  if (withList) read.list = async dir => {
    try { return git.git(revision ? ['ls-tree', '--name-only', revision, ...(dir === '.' ? [] : [dir + '/'])] : ['ls-files', '--', dir === '.' ? '.' : dir + '/'], root).split('\n').filter(Boolean); } catch { return []; }
  };
  return read;
}

/** Validates the --prove family up front; null when proving was not requested. */
function proveSetup(options) {
  if (!options.prove && !options.onlyProven) {
    if (options.proveSandbox !== undefined || options.provePull) throw new UsageError('--prove-sandbox and --prove-pull need --prove.');
    return null;
  }
  let policy;
  try { policy = prove.normalizePolicy(options.onlyProven ? 'only-proven' : options.provePolicy); } catch (e) { throw new UsageError(e.message); }
  if (options.onlyProven && options.provePolicy && options.provePolicy !== 'only-proven') throw new UsageError('--only-proven conflicts with --prove-policy.');
  const number = (value, name, min, max, fallback) => {
    if (value === undefined) return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${name} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  let sandboxMode;
  try { sandboxMode = proveContainer.normalizeSandbox(options.proveSandbox); } catch (e) { throw new UsageError(e.message); }
  return { policy, sandboxMode, pull: Boolean(options.provePull), allowNoIsolation: Boolean(options.proveNoIsolation), timeoutMs: number(options.proveTimeout, '--prove-timeout', 1, 300, prove.LIMITS.timeoutMs / 1000) * 1000,
    max: number(options.proveMax, '--prove-max', 1, 50, prove.LIMITS.maxFindings) };
}

const SEVERITY_ORDER = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/** Thrown to stop a review that must not run (no consent) so --fail-open can skip it with a one-line message. */
class SkipReview extends Error {}

function askYesNo(io, question) {
  return new Promise(resolve => {
    const rl = require('node:readline').createInterface({ input: io.stdin, output: io.stderr, terminal: false });
    rl.question(question, answer => { rl.close(); resolve(/^y(es)?$/i.test(answer.trim())); });
    rl.on('close', () => resolve(false));
  });
}

/** One-time notice that the diff leaves the machine. Unattended runs (--fail-open) never send without a recorded yes. */
async function ensureConsent(options, io, settings) {
  if (consent.granted(settings, io.env)) return;
  if (options.yes) { consent.grant(settings, io.env); return; }
  if (options.failOpen) throw new SkipReview(`no permission recorded to send code to ${consent.destination(settings)}; run "pullpilot review --yes" once to allow it`);
  if (io.stdin?.isTTY && io.stderr?.isTTY) {
    io.stderr.write(consent.notice(settings).replace(/ Run with --yes.*$/, '') + '\n');
    if (!(await askYesNo(io, 'Send code for review? [y/N] '))) throw new SkipReview('not sent; nothing was reviewed');
    consent.grant(settings, io.env);
    return;
  }
  // Non-interactive runs keep working as before; they get the notice once.
  if (options.audience !== 'agent' && !consent.noticed(settings, io.env)) { io.stderr.write(`pullpilot: ${consent.notice(settings)}\n`); consent.markNoticed(settings, io.env); }
}

async function runReview(options, io) {
  if (!options.failOpen) return runReviewCore(options, io);
  try { return await runReviewCore(options, io); } catch (error) {
    if (error instanceof UsageError) throw error;
    const reason = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timed out' : safety_oneLine(error?.message || String(error));
    io.stderr.write(`pullpilot: review skipped (${reason}); commit not blocked.\n`);
    return 0;
  }
}
const safety_oneLine = text => require('./format.cjs').oneLine(text).slice(0, 200);

/** Proof tests are built from files read here: secret files read as missing so they never reach the model or the temp copy. */
const proveReader = read => { const guarded = async file => (safety.isSensitivePath(file) ? null : read(file)); if (read.list) guarded.list = async dir => (await read.list(dir)).filter(name => !safety.isSensitivePath(name)); return guarded; };

/** The skeptic sends code excerpts to the provider: secret files read as missing and secret-like values are masked. */
const skepticReader = read => async file => {
  if (safety.isSensitivePath(file)) return null;
  const text = await read(file);
  return typeof text === 'string' ? safety.redact(text).diff : text;
};

async function runReviewCore(options, io) {
  if (!options.skeptic && (options.showHidden || options.hideSecondLook || options.failOnSecondLook || options.maxSkepticCalls !== undefined || options.minConfidence !== undefined)) throw new UsageError('--min-confidence, --show-hidden, --hide-second-look, --fail-on-second-look and --max-skeptic-calls need --skeptic.');
  if (options.hideSecondLook && options.failOnSecondLook) throw new UsageError('--hide-second-look and --fail-on-second-look cannot be combined.');
  if (options.skeptic) { try { skeptic.resolveOptions(options); } catch (error) { throw new UsageError(error.message); } }
  const { format, output } = reportSetup(options, io);
  const audience = options.audience || 'human';
  if (!['human', 'agent'].includes(audience)) throw new UsageError('--audience must be human or agent.');
  if (options.timeout !== undefined && options.timeoutSeconds !== undefined) throw new UsageError('Use either --timeout or --timeout-seconds, not both.');
  const failOn = options.failOn === undefined ? null : String(options.failOn).toUpperCase();
  if (failOn !== null && !hook.SEVERITIES.includes(failOn.toLowerCase())) throw new UsageError(`--fail-on must be one of ${hook.SEVERITIES.join(', ')}.`);
  if (options.staged && options.investigate === true) throw new UsageError('--staged cannot be combined with --investigate: investigation reads the working tree, not the index.');
  const timeoutMs = options.timeoutSeconds !== undefined ? Number(options.timeoutSeconds) * 1000
    : options.timeout !== undefined ? Number(options.timeout) * 60_000 : (options.fast ? 60 : 10 * 60) * 1000;
  if (options.timeoutSeconds !== undefined && !(Number.isFinite(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 3_600_000)) throw new UsageError('--timeout-seconds must be between 1 and 3600.');
  if (options.timeoutSeconds === undefined && !(Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= 120 * 60_000)) throw new UsageError('--timeout must be between 1 and 120 minutes.');
  const proveOptions = proveSetup(options);

  const { backend, root, aiprConfig, rulesFile } = prepare(io);
  const collected = git.collectDiff(root, options);
  const { settings, provider, model } = buildProvider(io, backend);
  // Secret files never leave the machine, and secret-like values are masked, for every target.
  const guarded = safety.protect(collected.diff);
  const safetyLine = safety.describe(guarded);
  if (safetyLine) io.stderr.write(`${safetyLine}\n`);
  if (guarded.diff.trim()) await ensureConsent(options, io, settings);
  // Preserve the existing provider-review progress contract; scan/delegation
  // preparation is TTY-aware because those can enumerate many files.
  const progress = audience === 'human' && options.progress !== false && (format === 'text' || options.progress === true)
    ? message => io.stderr.write(`• ${message}\n`) : () => {};
  const signal = AbortSignal.timeout(timeoutMs);
  // On by default; --no-investigate or a repository context opt-out gives the single-pass review. An explicit
  // --investigate with context disabled still fails, so the request is never silently dropped.
  // --staged and --fast review the diff alone: investigation reads the working tree and is slow.
  const investigate = options.investigate ?? (!options.staged && !options.fast && aiprConfig.context?.enabled !== false);
  const investigation = investigate ? require('./investigation.cjs').createLocalInvestigation({ backend, root, collected, aiprConfig, signal }) : undefined;
  progress('Learning project conventions');
  const learning = history.enabled(io.env) ? paths => safety.redact(String(history.learningText({ root, paths, env: io.env }) ?? '')).diff : undefined;
  const learned = await discovery.classify({ backend, provider: safety.guardProvider(provider), signal, discovery: discovery.discover({ backend, root, aiprConfig, env: io.env }) });
  const linters = options.linters === false || options.fast ? undefined : { readFile: revisionReader(root, collected), executor: io.linterExecutor };
  let result = await engine.reviewDiff({ backend, provider: safety.guardProvider(provider), diff: guarded.diff, aiprConfig, discovery: learned, linters, learning,
    signal, env: io.env, onProgress: progress, investigationForGroup: investigation ? () => investigation.forGroup() : undefined });
  if (history.enabled(io.env)) result = await history.filterFindings({ root, result, readFile: revisionReader(root, collected) });
  let finalResult = result;
  if (options.skeptic) {
    progress('Running the skeptic pass');
    try { finalResult = await skeptic.applyToResult({ result, ask: skeptic.askFor(safety.guardProvider(provider)), readFile: skepticReader(revisionReader(root, collected)), options, signal, onProgress: progress }); }
    catch (error) { if (error instanceof skeptic.SkepticError) throw new UsageError(error.message); throw error; }
  }
  if (proveOptions) {
    io.stderr.write(`• --prove: running model-written tests from a temporary copy (no network, scrubbed environment; sandbox: ${proveOptions.sandboxMode}). This executes generated code.\n`);
    const { sandboxMode, pull, ...proveRest } = proveOptions;
    const sandbox = proveContainer.createSandbox({ mode: sandboxMode, pull, env: io.env, onWarn: message => io.stderr.write(message) });
    await prove.proveFindings({ result: finalResult, ...proveRest, sandbox, readFile: proveReader(revisionReader(root, collected, true)), root, signal, env: io.env, onProgress: progress,
      generate: request => safety.guardProvider(provider).completeJson({ ...request, signal }) });
  }
  if (options.ruleChecks !== false) {
    progress('Running rule checks');
    checks.mergeIntoResult(finalResult, await checks.checkTarget({ root, options, checksFile: options.checksFile, target: checks.collectTarget(root, options, collected), exclude: [...(result.ignoredFiles ?? []), ...(guarded.skipped ?? [])] }));
  }
  const payload = { collected, result: finalResult, provider: settings.provider, model, rulesFile, safety: { sensitiveFilesSkipped: guarded.skipped, redactions: guarded.redactions } };
  reports.emit({ payload, json: formatJson(payload), text: formatText(payload), format, output, io });
  if (failOn) {
    const limit = SEVERITY_ORDER.indexOf(failOn);
    // Main list only, so doubtful findings never block a commit; --fail-on-second-look adds them.
    const counted = options.failOnSecondLook ? [...finalResult.findings, ...(finalResult.secondLook ?? [])] : finalResult.findings;
    const blocking = counted.filter(finding => SEVERITY_ORDER.indexOf(String(finding.priority).toUpperCase()) >= limit);
    if (blocking.length) {
      io.stderr.write(`pullpilot: ${blocking.length} finding${blocking.length === 1 ? '' : 's'} at or above ${failOn.toLowerCase()} (--fail-on).\n`);
      return hook.EXIT_FINDINGS;
    }
  }
  if (finalResult.failures.length && options.failOpen) {
    io.stderr.write(`pullpilot: review incomplete (${result.failures.length} group${result.failures.length === 1 ? '' : 's'} failed); commit not blocked.\n`);
    return 0;
  }
  return result.failures.length ? 1 : 0;
}

function runHook(positional, options, paths, io) {
  const usage = 'Usage: pullpilot hook install|uninstall|status [--fail-on low|medium|high|critical] [--timeout-seconds <n>] [--force] [--dry-run] [--yes]';
  const [action] = positional;
  if (positional.length !== 1 || paths.length || !['install', 'uninstall', 'status'].includes(action)) throw new UsageError(usage);
  const root = git.repoRoot(io.cwd);
  const env = io.env;
  let result;
  if (action === 'install') {
    const failOn = (options.failOn || 'high').toLowerCase();
    const seconds = options.timeoutSeconds === undefined ? 60 : Number(options.timeoutSeconds);
    try { result = hook.install({ root, env, failOn, seconds, force: options.force, dryRun: options.dryRun, cliPath: require('node:path').resolve(__dirname, '../bin/pullpilot.cjs') }); }
    catch (error) { if (error instanceof hook.HookError) throw new UsageError(error.message); throw error; }
    const lines = [result.message];
    if (['INSTALLED', 'UPDATED', 'MANAGER'].includes(result.status)) {
      const settings = config.resolveSettings(env);
      if (!settings.provider) lines.push('No provider is set, so the hook will skip reviews until you run: pullpilot config set provider <provider>');
      else if (options.yes && result.status !== 'DRY_RUN') { consent.grant(settings, env); lines.push(`Recorded permission to send staged code to ${consent.destination(settings)}.`); }
      else if (!consent.granted(settings, env)) lines.push(`The hook sends staged code to ${consent.destination(settings)} and will skip reviews until you allow it: pullpilot hook install --yes (or pullpilot review --yes).`);
    }
    if (result.status === 'INSTALLED' || result.status === 'UPDATED') lines.push('Skip once with: git commit --no-verify. The hook never blocks a commit because Pull Pilot itself failed.');
    io.stdout.write(lines.join('\n') + '\n');
    return result.status === 'CONFLICT' ? 1 : 0;
  }
  result = action === 'uninstall' ? hook.uninstall({ root, env, dryRun: options.dryRun }) : hook.status({ root, env });
  io.stdout.write(result.message + '\n');
  return 0;
}

async function runLlmTest(io) {
  const backend = (io.loadBackend || engine.loadBackend)(io.env);
  const { settings, provider, model } = buildProvider(io, backend);
  const sample = 'diff --git a/hello.js b/hello.js\nnew file mode 100644\n--- /dev/null\n+++ b/hello.js\n@@ -0,0 +1 @@\n+module.exports = () => \'hello\';\n';
  io.stderr.write(`• Sending a one-line test review to ${settings.provider} (${model})\n`);
  await provider.analyzeCode(sample, [], undefined, { signal: AbortSignal.timeout(90_000) });
  io.stdout.write(`OK: ${settings.provider} answered with a valid review.\n`);
  return 0;
}

async function runContext(positional, options, io) {
  const [action, value] = positional;
  if (Object.hasOwn(callgraph.ACTIONS, action)) {
    if (action === 'graph' ? positional.length !== 1 : !value || positional.length !== 2) throw new UsageError('Usage: pullpilot context callers|tests|siblings <symbol> | context graph [target]');
    const { backend, root, aiprConfig } = prepare(io);
    const collected = action === 'graph' ? git.collectDiff(root, options) : undefined;
    io.stdout.write(JSON.stringify(callgraph.run({ backend, root, aiprConfig, action, symbol: value, collected }), null, 2) + '\n');
    return 0;
  }
  const names = { find: 'find_files', search: 'search_code', read: 'read_file' };
  if (!Object.hasOwn(names, action) || !value || positional.length !== 2) throw new UsageError('Usage: pullpilot context find|search|read <value> | callers|tests|siblings <symbol> | graph');
  const { backend, root, aiprConfig } = prepare(io);
  const collected = git.collectDiff(root, options), signal = AbortSignal.timeout(30000);
  const tools = require('./investigation.cjs').createLocalInvestigation({ backend, root, aiprConfig, collected, signal }).forGroup();
  const input = action === 'read' ? { path: value,
    ...(options.startLine !== undefined ? { startLine: Number(options.startLine) } : {}),
    ...(options.endLine !== undefined ? { endLine: Number(options.endLine) } : {}) }
    : { query: value, ...(options.scanPath ? { pathPrefix: options.scanPath } : {}) };
  const result = await tools.execute(names[action], input, signal);
  // JSON includes partial/error status; this command never claims files reviewed.
  io.stdout.write(result.isError ? JSON.stringify({ error: result.content, partial: true, reason: result.reason }) + '\n' : result.content + '\n');
  return result.isError ? 1 : 0;
}

/** Prompt text from this repo's own history and owner decisions, or undefined when learning is off. */
function learningFor(root, io) {
  return history.enabled(io.env) ? paths => history.learningText({ root, paths, env: io.env }) : undefined;
}

async function runDelegate(positional, options, paths, io) {
  const [action] = positional;
  if (action === 'preview' && options.format && !['text', 'json', 'markdown'].includes(options.format)) throw new UsageError('--format must be text, json or markdown.');
  if (action === 'scan') return runScan(positional.slice(1), options, paths, io);
  const { backend, root, aiprConfig, rulesFile } = prepare(io);
  if (action === 'submit' || action === 'finish') return await runDelegateEnd(action, positional, options, paths, io, { backend, root, aiprConfig });
  if (action === 'review' || (action === 'preview' && (options.format === 'text' || options.format === 'markdown' || options.markdown || options.output))) {
    if (positional.length !== 1 || paths.length || options.investigate !== undefined || options.timeout) throw new UsageError('Usage: pullpilot delegate review [target] [--group <id>] [--json|--markdown]');
    const { format, output } = reportSetup(options, io);
    const progress = progressFor(options, format, io);
    progress('Preparing Git changes (not reviewing)');
    // Before reading the diff, so the run's own bookkeeping files never change what the plan sees.
    try { ledger.ensureDir(root, io.env); } catch { /* recording is best effort; the plan still works */ }
    const collected = git.collectDiff(root, options);
    const learned = discovery.discover({ backend, root, aiprConfig, env: io.env });
    let secondPass;
    try { secondPass = options.minConfidence === undefined ? undefined : { minConfidence: skeptic.resolveOptions({ minConfidence: options.minConfidence }).minConfidence }; } catch (error) { throw new UsageError(error.message); }
    const payload = delegate.planReview({ backend, collected, aiprConfig, rulesFile, env: io.env, discovery: learned, groupId: options.group, secondPass, learning: learningFor(root, io) });
    if (options.ruleChecks !== false) checks.attachToPlan(payload, await ruleChecksFor(root, collected, options, payload));
    recordDelegateState(root, { backend, collected, aiprConfig, payload, io });
    progress('Delegated review preparation complete');
    reports.emit({ payload, text: delegate.formatPlan(payload), format, output, io }); return 0;
  }
  if (action === 'rules') {
    const targets = [...positional.slice(1), ...paths];
    const collected = targets.length ? undefined : git.collectDiff(root, options);
    const selected = targets.length ? targets : delegate.preview({ backend, collected, aiprConfig, rulesFile, env: io.env }).files.map(file => file.path);
    const learned = discovery.discover({ backend, root, aiprConfig, env: io.env });
    io.stdout.write(delegate.rules({ backend, aiprConfig, paths: selected, env: io.env, discovery: learned, learning: learningFor(root, io) })); return 0;
  }
  const collected = git.collectDiff(root, options);
  if (action === 'preview') {
    io.stdout.write(JSON.stringify(delegate.preview({ backend, collected, aiprConfig, rulesFile, env: io.env }), null, 2) + '\n');
    return 0;
  }
  if (action === 'diff') { io.stdout.write(delegate.filteredDiff({ backend, collected, aiprConfig, paths })); return 0; }
  throw new UsageError('Usage: pullpilot delegate review|preview|diff|rules|scan|submit|finish');
}

/** Remembers the plan (manifest) or the group an agent just read, so submit and finish can hold the run to it. Best effort. */
function recordDelegateState(root, { backend, collected, aiprConfig, payload, io }) {
  try {
    const shas = delegateRun.chunkShas({ backend, collected, aiprConfig });
    if (payload.group) delegateRun.recordRead(root, { groupId: payload.group.id, paths: payload.group.paths, shas }, io.env);
    else delegateRun.recordPlan(root, { payload, shas }, io.env);
  } catch (error) { io.stderr.write(`pullpilot: could not record this delegate step, so finish cannot hold the run to it: ${error.message}\n`); }
}

async function readStdin(io, cap) {
  const chunks = []; let size = 0;
  for await (const chunk of io.stdin) { size += chunk.length; if (size > cap) throw new UsageError(`The findings are over ${cap} bytes.`); chunks.push(Buffer.from(chunk)); }
  return Buffer.concat(chunks).toString('utf8');
}

/** delegate submit and delegate finish. Both rebuild the planned target unless the caller passes target flags. */
async function runDelegateEnd(action, positional, options, paths, io, { backend, root, aiprConfig }) {
  const usage = action === 'submit' ? 'Usage: pullpilot delegate submit --file <findings.json|-> [--json]'
    : 'Usage: pullpilot delegate finish [--fail-on critical|high|medium|low|info] [--min-confidence <0-1>] [--fail-on-second-look] [--hide-second-look] [--allow-incomplete] [--no-checks] [--json]';
  if (positional.length !== 1 || paths.length || options.scanPath || options.group || options.timeout || options.investigate !== undefined) throw new UsageError(usage);
  if (action === 'submit' && !options.file) throw new UsageError(usage);
  const { format } = reportSetup(options, io);
  const plan = ledger.load(root, io.env).delegate?.plan;
  if (!plan) throw new UsageError('No delegate plan is recorded. Run pullpilot delegate review --json first (with your target flags), review the groups, then submit and finish.');
  const explicit = Boolean(options.commit || options.from || options.to || options.staged);
  const targetOptions = explicit ? options : delegateRun.targetOptions(plan.target);
  const collected = git.collectDiff(root, targetOptions);
  try {
    if (action === 'submit') {
      let text;
      if (options.file === '-') text = await readStdin(io, delegateRun.LIMITS.maxInputBytes);
      else {
        const file = path.resolve(io.cwd, options.file);
        let stat; try { stat = fs.statSync(file); } catch (error) { throw new UsageError(`Cannot read ${options.file}: ${error.code === 'ENOENT' ? 'no such file' : error.message}`); }
        if (!stat.isFile() || stat.size > delegateRun.LIMITS.maxInputBytes) throw new UsageError(`${options.file} must be a regular file of at most ${delegateRun.LIMITS.maxInputBytes} bytes.`);
        text = fs.readFileSync(file, 'utf8');
      }
      const { FINDING_CATEGORIES, FINDING_SEVERITIES } = backend('services/ai/finding-taxonomy.js');
      const result = await delegateRun.submit({ root, text, readFile: revisionReader(root, collected), env: io.env,
        taxonomy: { categories: [...FINDING_CATEGORIES], severities: [...FINDING_SEVERITIES] } });
      io.stdout.write(format === 'json' ? JSON.stringify(result, null, 2) + '\n' : delegateRun.formatSubmit(result));
      return 0;
    }
    const failOn = options.failOn === undefined ? null : String(options.failOn).toUpperCase();
    if (failOn && !checks.SEVERITIES.includes(failOn)) throw new UsageError('--fail-on must be critical, high, medium, low or info.');
    let minConfidence;
    try { minConfidence = options.minConfidence === undefined ? undefined : skeptic.resolveOptions({ minConfidence: options.minConfidence }).minConfidence; } catch (error) { throw new UsageError(error.message); }
    const outcome = options.ruleChecks === false ? null : await checks.checkTarget({ root, options: targetOptions, checksFile: options.checksFile, exclude: plan.excluded ?? [],
      target: checks.collectTarget(root, targetOptions, collected) });
    const report = await delegateRun.evaluate({ root, env: io.env, currentShas: delegateRun.chunkShas({ backend, collected, aiprConfig }), minConfidence, failOn,
      ruleFindings: outcome?.findings ?? [], dismissed: delegateRun.loadDismissed(root), hideSecondLook: options.hideSecondLook, failOnSecondLook: options.failOnSecondLook });
    io.stdout.write(format === 'json' ? JSON.stringify(report, null, 2) + '\n' : delegateRun.formatFinish(report, { allowIncomplete: options.allowIncomplete }));
    return delegateRun.exitCode(report);
  } catch (error) {
    if (error instanceof delegateRun.DelegateUsageError) throw new UsageError(error.message);
    throw error;
  }
}

/** Rule checks over the same target a delegated review reads; files the plan skipped are not checked. */
async function ruleChecksFor(root, collected, options, payload) {
  const skipped = (payload.files ?? []).filter(file => file.status === 'SKIPPED').map(file => file.path);
  return checks.checkTarget({ root, options, checksFile: options.checksFile, exclude: skipped,
    target: checks.collectTarget(root, options, collected) });
}

async function runCheck(rest, options, io) {
  if (rest.length) throw new UsageError('Usage: pullpilot check [--staged|--all|--commit <ref>|--from <ref> --to <ref>] [--fail-on critical|high|medium|low|info] [--format text|json] [--checks-file <path>]');
  const failOn = String(options.failOn ?? 'high').toUpperCase();
  if (!checks.SEVERITIES.includes(failOn)) throw new UsageError('--fail-on must be critical, high, medium, low or info.');
  if (options.staged && options.all) throw new UsageError('Use either --staged or --all, not both.');
  if (options.staged && (options.commit || options.from || options.to)) throw new UsageError('--staged cannot be combined with --commit or --from/--to.');
  const format = options.json ? 'json' : options.format || 'text';
  if (!['text', 'json'].includes(format)) throw new UsageError('--format must be text or json.');
  const root = git.repoRoot(io.cwd);
  const outcome = await checks.checkTarget({ root, options, checksFile: options.checksFile });
  io.stdout.write(format === 'json' ? checks.formatJson(outcome, failOn) : checks.formatText(outcome, failOn));
  return outcome && checks.atLeast(outcome.findings, failOn).length ? 1 : 0;
}

function runChecksImport(rest, options, io) {
  if (rest[0] !== 'import' || rest.length !== 2) throw new UsageError('Usage: pullpilot checks import <CLAUDE.md|rules.md>');
  const file = path.resolve(io.cwd, rest[1]);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new UsageError(`Cannot read ${rest[1]}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`); }
  const result = checks.importRules(text, path.basename(file));
  io.stdout.write(result.text);
  io.stderr.write(`${result.drafted} draft check(s) from ${result.bullets} bullet(s); ${result.unmatched} not pattern-matchable. All drafts are disabled until you finish them.\n`);
  return 0;
}

function runScan(positional, options, paths, io) {
  if (positional.length > 1 || paths.length || (positional.length && options.scanPath)) throw new UsageError('Usage: pullpilot scan [path] [--group <id>] [--resume|--changed-only] [--format text|json]');
  if (options.commit || options.from || options.to || options.timeout || options.audience) throw new UsageError('scan reviews current full files; Git diff targets, --timeout and --audience do not apply.');
  if (options.resume && options.changedOnly) throw new UsageError('Use --resume or --changed-only, not both.');
  const { format, output } = reportSetup(options, io);
  const prepared = prepare(io);
  const resume = options.resume || options.changedOnly
    ? coverage.createResume({ root: prepared.root, env: io.env, changedOnly: !!options.changedOnly, readSource: scan.readSource }) : null;
  const result = scan.plan({ ...prepared, cwd: io.cwd, target: options.scanPath || positional[0] || '.', env: io.env, onProgress: progressFor(options, format, io), resume });
  let payload;
  if (options.group) {
    let source = result;
    if (resume && !result.manifest.groups.some(group => group.id === options.group)) source = coverage.plannedResult({ root: prepared.root, env: io.env, id: options.group, result, readSource: scan.readSource }) ?? result;
    payload = scan.group({ ...prepared, ...source, env: io.env, id: options.group });
    try { ledger.recordHandout(prepared.root, { groupId: options.group, scope: payload.scope, runId: options.run, files: payload.files.map(file => ({ path: file.path, sha256: file.sha256 })) }, io.env); }
    catch (error) { io.stderr.write(`pullpilot: could not record this group in the coverage ledger, so it cannot be marked reviewed: ${error.message}\n`); }
  } else {
    payload = result.manifest;
    if (resume) {
      const shas = new Map(result.manifest.files.filter(file => file.sha256).map(file => [file.path, file.sha256]));
      ledger.recordPlan(prepared.root, result.manifest.groups.map(group => ({ ...group, scope: result.manifest.scope, shas: Object.fromEntries(group.paths.map(p => [p, shas.get(p)])) })), io.env);
    }
  }
  reports.emit({ payload, text: scan.formatText(payload), format, output, io });
  return 0;
}

async function runFindings(positional, options, io) {
  const usage = 'Usage: pullpilot findings dismiss <id|path:line> --reason <why> [--category <c>] | list | restore <id> | accept "<decision>" [--area <glob>] | unaccept <id> | history  (add --json)';
  const [action, value] = positional;
  const root = git.repoRoot(io.cwd);
  const out = data => io.stdout.write(options.json ? JSON.stringify(data, null, 2) + '\n' : data.text);
  const wantsValue = ['dismiss', 'restore', 'accept', 'unaccept'].includes(action);
  if (!['list', 'history'].includes(action) && !wantsValue) throw new UsageError(usage);
  if (positional.length !== (wantsValue ? 2 : 1)) throw new UsageError(usage);
  if ((options.reason || options.category) && action !== 'dismiss') throw new UsageError('--reason and --category apply only to findings dismiss.');
  if (options.area && action !== 'accept') throw new UsageError('--area applies only to findings accept.');
  try {
    if (action === 'dismiss') {
      const readFile = async relative => scan.readSource(root, relative).content ?? null;
      const { fp, issue } = await history.resolveReference({ root, ref: value, category: options.category, readFile });
      const entry = history.addDismissal(root, { fp, reason: options.reason, issue });
      return out({ dismissed: entry, text: `Dismissed ${entry.id} (${entry.path}, ${entry.category}). Commit .pullpilot/dismissed.json to share it.\n` }), 0;
    }
    if (action === 'restore') { const e = history.restoreDismissal(root, value); return out({ restored: e, text: `Restored ${e.id}; it can be raised again.\n` }), 0; }
    if (action === 'accept') { const e = history.addAccepted(root, { text: value, area: options.area }); return out({ accepted: e, text: `Recorded ${e.id}. Reviewers will be told not to re-raise it. Commit .pullpilot/accepted.json to share it.\n` }), 0; }
    if (action === 'unaccept') { const e = history.removeAccepted(root, value); return out({ removed: e, text: `Removed ${e.id}.\n` }), 0; }
    if (action === 'history') { const m = history.mineBugHistory(root, io.env); return out({ ...m, text: history.formatHistory(m) }), 0; }
    const dismissed = history.loadDismissed(root), accepted = history.loadAccepted(root);
    return out({ dismissed, accepted, text: [`Dismissed findings (${dismissed.length}):`, ...dismissed.map(e => `  ${e.id}  ${e.path} [${e.category}] ${e.reason}`),
      `Known-accepted decisions (${accepted.length}):`, ...accepted.map(e => `  ${e.id}  ${e.text}${e.area ? ` (${e.area})` : ''}`), ''].join('\n') }), 0;
  } catch (error) {
    if (error instanceof history.HistoryError) throw new UsageError(error.message);
    throw error;
  }
}

function runLedger(positional, options, paths, io) {
  const [action, ...args] = positional;
  const usage = 'Usage: pullpilot ledger status [path] [--json] | pullpilot ledger mark <group> --reviewed|--skipped <reason>|--failed <reason> [--findings <n|path=n,...>] [--run <id>]';
  if (paths.length || options.markdown || options.output || options.commit || options.from || options.to || options.timeout || options.audience) throw new UsageError(usage);
  const { format } = reportSetup(options, io);
  const write = (payload, text) => io.stdout.write(format === 'json' ? JSON.stringify(payload, null, 2) + '\n' : text);
  if (action === 'status') {
    if (args.length > 1 || (args.length && options.scanPath) || options.group || options.reviewed || options.skipped || options.failed || options.findings) throw new UsageError(usage);
    const prepared = prepare(io);
    const collected = scan.collect({ ...prepared, cwd: io.cwd, target: options.scanPath || args[0] || '.',
      limits: { ...scan.LIMITS, maxFiles: Infinity, maxTotalBytes: Infinity } });
    const result = coverage.status({ collected, root: prepared.root, env: io.env });
    write(result, coverage.formatStatus(result));
    return 0;
  }
  if (action === 'mark') {
    const chosen = [options.reviewed ? 'reviewed' : null, options.skipped !== undefined ? 'skipped' : null, options.failed !== undefined ? 'failed' : null].filter(Boolean);
    if (args.length !== 1 || chosen.length !== 1 || options.scanPath || options.group) throw new UsageError(usage);
    const status = chosen[0];
    const result = ledger.markGroup(git.repoRoot(io.cwd), { id: args[0], status, reason: options[status], findings: options.findings, runId: options.run }, io.env);
    write(result, `Marked ${result.files.length} file${result.files.length === 1 ? '' : 's'} ${status} (group ${result.groupId.slice(0, 14)}…)${result.findings !== null ? `, ${result.findings} finding${result.findings === 1 ? '' : 's'}` : ''}. Run pullpilot ledger status for coverage.\n`);
    return 0;
  }
  throw new UsageError(usage);
}

async function runRules(positional, options, io) {
  const usage = 'Usage: pullpilot rules check <path> | rules discover [--check] [--json | --format text|json]';
  if (!((positional[0] === 'check' && positional.length === 2) || (positional[0] === 'discover' && positional.length === 1))) throw new UsageError(usage);
  if (options.json && options.format && options.format !== 'json') throw new UsageError('Choose either --json or --format text.');
  const format = options.json ? 'json' : options.format || 'text';
  if (!['text', 'json'].includes(format)) throw new UsageError('--format must be text or json.');
  const { backend, root, aiprConfig, rulesFile } = prepare(io);
  const found = discovery.discover({ backend, root, aiprConfig, env: io.env });
  const learned = positional[0] === 'discover' && options.check
    ? await discovery.classify({ backend, discovery: found, provider: buildProvider(io, backend).provider, signal: AbortSignal.timeout(120_000) }) : found;
  if (positional[0] === 'discover') {
    io.stdout.write(format === 'json' ? JSON.stringify(learned ?? { disabled: true }, null, 2) + '\n' : discovery.formatText(learned));
    return 0;
  }
  const { resolveRules, rolloutMode } = backend('services/review-rules/resolver.js');
  const resolved = resolveRules([positional[1]], aiprConfig.guidelines, aiprConfig.review_rules, [], rolloutMode(io.env));
  const file = resolved.files[0];
  const conventions = discovery.conventionsFor(backend, learned, [file.path]);
  const payload = { ...resolved, rulesFile: rulesFile || 'defaults', configurationSource: 'working-tree', conventions,
    globalGuidelines: aiprConfig.guidelines, estimateScope: 'Rule text only; excludes shared policy, diff, context and provider overhead.' };
  io.stdout.write(format === 'json' ? JSON.stringify(payload, null, 2) + '\n' : [
    `Path: ${file.path}`, `Configuration: ${payload.rulesFile} (working tree)`, `Pack mode: ${resolved.mode}`,
    `Packs: ${file.packIds.map((id, index) => `${id}@${file.packVersions[index]}`).join(', ') || '(none)'}`,
    `Fallback: ${file.fallback || '(none)'}`, `Scoped owner rules: ${file.ownerRuleIds.join(', ') || '(none)'}`,
    `Unmatched/excluded rules: ${file.excludedRuleIds.join(', ') || '(none)'}`,
    `Rule text estimate: ${resolved.promptBytes} bytes (excludes shared policy, diff and context)`,
    ...resolved.ownerRules, resolved.guidance, conventions,
  ].filter(Boolean).join('\n') + '\n');
  return 0;
}

/** `pullpilot prove doctor`: exit 0 when containers are ready, 1 when Docker or an image is missing. */
function runProveDoctor(rest, options, io) {
  if (rest.length !== 1 || rest[0] !== 'doctor') throw new UsageError('Usage: pullpilot prove doctor [--json]');
  const report = proveContainer.doctor({ env: io.env ?? process.env });
  io.stdout.write(options.json ? JSON.stringify(report, null, 2) + '\n' : proveContainer.formatDoctor(report));
  return report.ready ? 0 : 1;
}

/** Returns the process exit code: 0 ok, 1 failed, 2 bad usage. */
async function main(argv, io) {
  try {
    const { positional, options, paths } = parseArgs(argv);
    if (options.version) { io.stdout.write(`${version}\n`); return 0; }
    const [command, ...rest] = positional;
    if (options.help || !command || command === 'help') { io.stdout.write(HELP); return 0; }
    if ((options.dryRun || options.force) && command !== 'agents' && command !== 'hook') throw new UsageError('--dry-run and --force apply only to agents install and hook install.');
    if (options.staged && !['review', 'delegate', 'context', 'check'].includes(command)) throw new UsageError('--staged applies only to review, delegate, context and check.');
    if (options.staged && command === 'delegate' && rest[0] === 'scan') throw new UsageError('scan reviews current full files; --staged does not apply.');
    if ((options.failOpen || options.fast) && command !== 'review') throw new UsageError('--fail-open and --fast apply only to review.');
    const delegateEnd = command === 'delegate' && ['submit', 'finish'].includes(rest[0]);
    if (options.failOn !== undefined && command !== 'review' && command !== 'hook' && command !== 'check' && !(command === 'delegate' && rest[0] === 'finish')) throw new UsageError('--fail-on applies only to review, check, hook install and delegate finish.');
    if (options.allowIncomplete && !(command === 'delegate' && rest[0] === 'finish')) throw new UsageError('--allow-incomplete applies only to delegate finish.');
    if (options.file !== undefined && !(command === 'delegate' && rest[0] === 'submit')) throw new UsageError('--file applies only to delegate submit.');
    if (delegateEnd && (options.markdown || options.output || options.progress !== undefined)) throw new UsageError(`delegate ${rest[0]} accepts --json, but not --markdown, --output or progress flags.`);
    if (options.timeoutSeconds !== undefined && command !== 'review' && command !== 'hook') throw new UsageError('--timeout-seconds applies only to review and hook install.');
    if (options.yes && command !== 'review' && command !== 'hook') throw new UsageError('--yes applies only to review and hook install.');
    const reportCommand = command === 'review' || command === 'scan' || command === 'agents' || command === 'ledger'
      || (command === 'delegate' && ['review', 'preview', 'scan', 'submit', 'finish'].includes(rest[0]));
    // rules and context print JSON too, so they take --json but not Markdown, --output or progress.
    const jsonCommand = command === 'rules' || command === 'context' || command === 'check' || command === 'findings' || command === 'prove';
    if (((options.json && !jsonCommand) || options.markdown || options.output || options.progress !== undefined) && !reportCommand) {
      throw new UsageError(jsonCommand ? `${command} accepts --json, but not --markdown, --output or progress flags.` : 'Report/progress flags apply to review, scan or delegated review/preview.');
    }
    if (command === 'agents') {
      if (rest.length !== 2 || rest[0] !== 'install' || paths.length || options.commit || options.from || options.to || options.group || options.scanPath || options.output) throw new UsageError('Usage: pullpilot agents install claude|codex|copilot|gemini|windsurf|cursor|cline|all [--dry-run] [--force] [--json]');
      const format = reportSetup(options, io).format;
      const result = agents.install({ root: git.repoRoot(io.cwd), agent: rest[1], dryRun: options.dryRun, force: options.force });
      io.stdout.write(format === 'json' ? JSON.stringify(result, null, 2) + '\n' : format === 'markdown' ? '# Pull Pilot integrations\n\n' + reports.fence(agents.formatText(result)) + '\n' : agents.formatText(result));
      return result.status === 'CONFLICT' ? 1 : 0;
    }
    if (command === 'hook') return runHook(rest, options, paths, io);
    const onFinish = command === 'delegate' && rest[0] === 'finish';
    if ((options.skeptic || options.showHidden || options.maxSkepticCalls !== undefined) && command !== 'review') throw new UsageError('--skeptic, --show-hidden and --max-skeptic-calls apply only to review.');
    if ((options.hideSecondLook || options.failOnSecondLook) && command !== 'review' && !onFinish) throw new UsageError('--hide-second-look and --fail-on-second-look apply only to review and delegate finish.');
    if (options.hideSecondLook && options.failOnSecondLook) throw new UsageError('--hide-second-look and --fail-on-second-look cannot be combined.');
    if (options.minConfidence !== undefined && !(command === 'review' || (command === 'delegate' && ['review', 'finish'].includes(rest[0])))) throw new UsageError('--min-confidence applies only to review, delegate review and delegate finish.');
    if (options.investigate !== undefined && command !== 'review') throw new UsageError('--investigate and --no-investigate apply only to review.');
    if (options.ruleChecks === false && !(command === 'review' || (command === 'delegate' && ['review', 'finish'].includes(rest[0])))) throw new UsageError('--no-checks applies only to review, delegate review and delegate finish.');
    if (options.all && command !== 'check') throw new UsageError('--all applies only to check.');
    if (options.checksFile !== undefined && !['check', 'review', 'delegate'].includes(command)) throw new UsageError('--checks-file applies only to check, review and delegate review.');
    if (options.linters === false && command !== 'review') throw new UsageError('--no-linters applies only to review.');
    if ((options.prove || options.onlyProven || options.proveNoIsolation || options.proveTimeout || options.proveMax || options.provePolicy || options.proveSandbox !== undefined || options.provePull) && command !== 'review') throw new UsageError('--prove and its options apply only to review.');
    if (options.check && !(command === 'rules' && rest[0] === 'discover')) throw new UsageError('--check applies only to rules discover.');
    if ((options.startLine !== undefined || options.endLine !== undefined) && !(command === 'context' && rest[0] === 'read')) throw new UsageError('Line ranges apply only to context read.');
    const scanLike = command === 'scan' || (command === 'delegate' && rest[0] === 'scan');
    if ((options.resume || options.changedOnly) && !scanLike) throw new UsageError('--resume and --changed-only apply only to scan.');
    if ((options.reviewed || options.skipped !== undefined || options.failed !== undefined || options.findings !== undefined) && command !== 'ledger') throw new UsageError('--reviewed, --skipped, --failed and --findings apply only to ledger mark.');
    if (options.run && !(command === 'ledger' || scanLike)) throw new UsageError('--run applies only to scan --group and ledger mark.');
    if (command === 'ledger') return runLedger(rest, options, paths, io);
    if (command === 'scan') return runScan(rest, options, paths, io);
    if ((options.scanPath || options.group) && !(command === 'delegate' && (rest[0] === 'scan' || (rest[0] === 'review' && !options.scanPath)))
      && !(command === 'context' && rest[0] === 'search' && !options.group)) throw new UsageError('--path and --group apply only to scan; context search also accepts --path.');
    if (command === 'findings') return await runFindings(rest, options, io);
    if (command === 'review') return await runReview(options, io);
    if (command === 'context') return await runContext(positional.slice(1), options, io);
    if (command === 'config') return await runConfig(rest, io);
    if (command === 'rules') return await runRules(rest, options, io);
    if (command === 'check') return await runCheck(rest, options, io);
    if (command === 'checks') return runChecksImport(rest, options, io);
    if (command === 'prove') return runProveDoctor(rest, options, io);
    if (command === 'llm' && rest[0] === 'test') return await runLlmTest(io);
    if (command === 'delegate') return await runDelegate(rest, options, paths, io);
    throw new UsageError(`Unknown command: ${command}. Run pullpilot --help.`);
  } catch (error) {
    if (error instanceof UsageError) { io.stderr.write(`${error.message}\n`); return 2; }
    const known = error instanceof config.ConfigError || error instanceof git.GitError || error instanceof engine.EngineError;
    io.stderr.write(`pullpilot: ${known ? error.message : error?.message || String(error)}\n`);
    return 1;
  }
}

module.exports = { HELP, UsageError, parseArgs, main };
