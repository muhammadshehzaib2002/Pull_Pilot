'use strict';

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
const agents = require('./agents.cjs');
const { version } = require('../package.json');

const HELP = `pullpilot ${version} — Pull Pilot code review on your machine

Usage:
  pullpilot agents install claude|codex|copilot|gemini|windsurf|cursor|cline|all [--dry-run] [--force]
  pullpilot delegate review [target] [--group <id>] [--json|--markdown]  review with your agent, no provider key
  pullpilot scan [path] [--group <id>] [--format text|json]  full-project audit with your coding agent
                                          (reads the checked-out branch; ask the user which branch first)
  pullpilot scan [path] --resume|--changed-only   only files not yet reviewed at their current content (pages past the file limit)
  pullpilot ledger status [path] [--json]  honest coverage: reviewed, stale, never-reviewed, skipped and excluded files
  pullpilot ledger mark <group> --reviewed|--skipped <reason>|--failed <reason> [--findings <n|path=n,...>]
                                          record a group your agent read (only groups scan --group handed out)
  pullpilot review [target] [--no-investigate] [--no-linters] [--format text|json] [--audience human|agent] [--timeout <minutes>]
                                          (runs the installed linters/SAST tools Pull Pilot supports; missing ones are skipped)
  pullpilot llm test
  pullpilot rules check <path> [--json]   inspect selection without calling a model
  pullpilot rules discover [--check] [--json]  conventions learned from docs, code and history
                                          (--check asks your provider to drop notes about how people work)
  pullpilot context find <keyword>              find eligible context files (no model call)
  pullpilot context search <text> [--path <dir>] search source for your coding agent
  pullpilot context read <path> [--start-line N --end-line N]  read numbered source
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

const FLAGS = { '--commit': 'commit', '-c': 'commit', '--from': 'from', '--to': 'to', '--format': 'format', '--audience': 'audience', '--timeout': 'timeout', '--path': 'scanPath', '--group': 'group', '--start-line': 'startLine', '--end-line': 'endLine', '--output': 'output',
  '--skipped': 'skipped', '--failed': 'failed', '--findings': 'findings', '--run': 'run' };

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
    if (arg === '--check') { options.check = true; continue; }
    if (arg === '--resume' || arg === '--changed-only' || arg === '--reviewed') { options[{ '--resume': 'resume', '--changed-only': 'changedOnly', '--reviewed': 'reviewed' }[arg]] = true; continue; }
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
function revisionReader(root, collected) {
  const revision = collected.mode === 'commit' ? collected.commit : collected.mode === 'range' ? collected.to : null;
  return async relative => {
    if (!revision) return scan.readSource(root, relative).content ?? null;
    try { return git.git(['show', `${revision}:${relative}`], root); } catch { return null; }
  };
}

async function runReview(options, io) {
  const { format, output } = reportSetup(options, io);
  const audience = options.audience || 'human';
  if (!['human', 'agent'].includes(audience)) throw new UsageError('--audience must be human or agent.');
  const minutes = options.timeout === undefined ? 10 : Number(options.timeout);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 120) throw new UsageError('--timeout must be between 1 and 120 minutes.');

  const { backend, root, aiprConfig, rulesFile } = prepare(io);
  const collected = git.collectDiff(root, options);
  const { settings, provider, model } = buildProvider(io, backend);
  // Preserve the existing provider-review progress contract; scan/delegation
  // preparation is TTY-aware because those can enumerate many files.
  const progress = audience === 'human' && options.progress !== false && (format === 'text' || options.progress === true)
    ? message => io.stderr.write(`• ${message}\n`) : () => {};
  const signal = AbortSignal.timeout(minutes * 60_000);
  // On by default; --no-investigate or a repository context opt-out gives the single-pass review. An explicit
  // --investigate with context disabled still fails, so the request is never silently dropped.
  const investigate = options.investigate ?? aiprConfig.context?.enabled !== false;
  const investigation = investigate ? require('./investigation.cjs').createLocalInvestigation({ backend, root, collected, aiprConfig, signal }) : undefined;
  progress('Learning project conventions');
  const learned = await discovery.classify({ backend, provider, signal, discovery: discovery.discover({ backend, root, aiprConfig, env: io.env }) });
  const linters = options.linters === false ? undefined : { readFile: revisionReader(root, collected), executor: io.linterExecutor };
  const result = await engine.reviewDiff({ backend, provider, diff: collected.diff, aiprConfig, discovery: learned, linters,
    signal, env: io.env, onProgress: progress, investigationForGroup: investigation ? () => investigation.forGroup() : undefined });
  const payload = { collected, result, provider: settings.provider, model, rulesFile };
  reports.emit({ payload, json: formatJson(payload), text: formatText(payload), format, output, io });
  return result.failures.length ? 1 : 0;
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
  const names = { find: 'find_files', search: 'search_code', read: 'read_file' };
  if (!Object.hasOwn(names, action) || !value || positional.length !== 2) throw new UsageError('Usage: pullpilot context find|search|read <value>');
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

function runDelegate(positional, options, paths, io) {
  const [action] = positional;
  if (action === 'preview' && options.format && !['text', 'json', 'markdown'].includes(options.format)) throw new UsageError('--format must be text, json or markdown.');
  if (action === 'scan') return runScan(positional.slice(1), options, paths, io);
  const { backend, root, aiprConfig, rulesFile } = prepare(io);
  if (action === 'review' || (action === 'preview' && (options.format === 'text' || options.format === 'markdown' || options.markdown || options.output))) {
    if (positional.length !== 1 || paths.length || options.investigate !== undefined || options.timeout) throw new UsageError('Usage: pullpilot delegate review [target] [--group <id>] [--json|--markdown]');
    const { format, output } = reportSetup(options, io);
    const progress = progressFor(options, format, io);
    progress('Preparing Git changes (not reviewing)');
    const collected = git.collectDiff(root, options);
    const learned = discovery.discover({ backend, root, aiprConfig, env: io.env });
    const payload = delegate.planReview({ backend, collected, aiprConfig, rulesFile, env: io.env, discovery: learned, groupId: options.group });
    progress('Delegated review preparation complete');
    reports.emit({ payload, text: delegate.formatPlan(payload), format, output, io }); return 0;
  }
  if (action === 'rules') {
    const targets = [...positional.slice(1), ...paths];
    const collected = targets.length ? undefined : git.collectDiff(root, options);
    const selected = targets.length ? targets : delegate.preview({ backend, collected, aiprConfig, rulesFile, env: io.env }).files.map(file => file.path);
    const learned = discovery.discover({ backend, root, aiprConfig, env: io.env });
    io.stdout.write(delegate.rules({ backend, aiprConfig, paths: selected, env: io.env, discovery: learned })); return 0;
  }
  const collected = git.collectDiff(root, options);
  if (action === 'preview') {
    io.stdout.write(JSON.stringify(delegate.preview({ backend, collected, aiprConfig, rulesFile, env: io.env }), null, 2) + '\n');
    return 0;
  }
  if (action === 'diff') { io.stdout.write(delegate.filteredDiff({ backend, collected, aiprConfig, paths })); return 0; }
  throw new UsageError('Usage: pullpilot delegate review|preview|diff|rules|scan');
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

/** Returns the process exit code: 0 ok, 1 failed, 2 bad usage. */
async function main(argv, io) {
  try {
    const { positional, options, paths } = parseArgs(argv);
    if (options.version) { io.stdout.write(`${version}\n`); return 0; }
    const [command, ...rest] = positional;
    if (options.help || !command || command === 'help') { io.stdout.write(HELP); return 0; }
    if ((options.dryRun || options.force) && command !== 'agents') throw new UsageError('--dry-run and --force apply only to agents install.');
    const reportCommand = command === 'review' || command === 'scan' || command === 'agents' || command === 'ledger'
      || (command === 'delegate' && ['review', 'preview', 'scan'].includes(rest[0]));
    // rules and context print JSON too, so they take --json but not Markdown, --output or progress.
    const jsonCommand = command === 'rules' || command === 'context';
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
    if (options.investigate !== undefined && command !== 'review') throw new UsageError('--investigate and --no-investigate apply only to review.');
    if (options.linters === false && command !== 'review') throw new UsageError('--no-linters applies only to review.');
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
    if (command === 'review') return await runReview(options, io);
    if (command === 'context') return await runContext(positional.slice(1), options, io);
    if (command === 'config') return await runConfig(rest, io);
    if (command === 'rules') return await runRules(rest, options, io);
    if (command === 'llm' && rest[0] === 'test') return await runLlmTest(io);
    if (command === 'delegate') return runDelegate(rest, options, paths, io);
    throw new UsageError(`Unknown command: ${command}. Run pullpilot --help.`);
  } catch (error) {
    if (error instanceof UsageError) { io.stderr.write(`${error.message}\n`); return 2; }
    const known = error instanceof config.ConfigError || error instanceof git.GitError || error instanceof engine.EngineError;
    io.stderr.write(`pullpilot: ${known ? error.message : error?.message || String(error)}\n`);
    return 1;
  }
}

module.exports = { HELP, UsageError, parseArgs, main };
