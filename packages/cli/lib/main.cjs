'use strict';

const config = require('./config.cjs');
const git = require('./git.cjs');
const engine = require('./engine.cjs');
const delegate = require('./delegate.cjs');
const scan = require('./scan.cjs');
const discovery = require('./discovery.cjs');
const { formatText, formatJson } = require('./format.cjs');
const { version } = require('../package.json');

const HELP = `pullpilot ${version} — Pull Pilot code review on your machine

Usage:
  pullpilot scan [path] [--group <id>] [--format text|json]  full-project audit with your coding agent
  pullpilot review [target] [--investigate] [--format text|json] [--audience human|agent] [--timeout <minutes>]
  pullpilot llm test
  pullpilot rules check <path> [--format text|json]  inspect selection without calling a model
  pullpilot rules discover [--check] [--format text|json]  conventions learned from docs, code and history
                                          (--check asks your provider to drop notes about how people work)
  pullpilot context find <keyword>              find eligible context files (no model call)
  pullpilot context search <text> [--path <dir>] search source for your coding agent
  pullpilot context read <path> [--start-line N --end-line N]  read numbered source
  pullpilot config set <key> <value>      keys: ${config.KEYS.join(', ')}  (use "-" to paste a secret)
  pullpilot config get|unset <key>
  pullpilot config show | path
  pullpilot delegate preview [target]     files to review, as JSON
  pullpilot delegate diff [target] [-- <path>...]
  pullpilot delegate rules                review instructions for Claude Code / Codex / Cursor
  pullpilot delegate scan [path]          alias for full-project scan (no provider key)

Target (default: staged, unstaged and untracked changes):
  --commit, -c <ref>                      one commit against its parent
  --from <ref> --to <ref>                 changes on <to> since it branched from <from>

Environment: PULLPILOT_PROVIDER, PULLPILOT_API_KEY, PULLPILOT_MODEL, PULLPILOT_OLLAMA_URL,
or the provider's own key variable (ANTHROPIC_API_KEY, OPENAI_API_KEY, ...).
`;

class UsageError extends Error {}

const FLAGS = { '--commit': 'commit', '-c': 'commit', '--from': 'from', '--to': 'to', '--format': 'format', '--audience': 'audience', '--timeout': 'timeout', '--path': 'scanPath', '--group': 'group', '--start-line': 'startLine', '--end-line': 'endLine' };

function parseArgs(argv) {
  const positional = [];
  const options = {};
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { paths.push(...argv.slice(i + 1)); break; }
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--version' || arg === '-v') { options.version = true; continue; }
    if (arg === '--investigate') { options.investigate = true; continue; }
    if (arg === '--check') { options.check = true; continue; }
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

async function runReview(options, io) {
  const format = options.format || 'text';
  const audience = options.audience || 'human';
  if (!['text', 'json'].includes(format)) throw new UsageError('--format must be text or json.');
  if (!['human', 'agent'].includes(audience)) throw new UsageError('--audience must be human or agent.');
  const minutes = options.timeout === undefined ? 10 : Number(options.timeout);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 120) throw new UsageError('--timeout must be between 1 and 120 minutes.');

  const { backend, root, aiprConfig, rulesFile } = prepare(io);
  const collected = git.collectDiff(root, options);
  const { settings, provider, model } = buildProvider(io, backend);
  const progress = audience === 'human' && format === 'text' ? message => io.stderr.write(`• ${message}\n`) : () => {};
  const signal = AbortSignal.timeout(minutes * 60_000);
  const investigation = options.investigate ? require('./investigation.cjs').createLocalInvestigation({ backend, root, collected, aiprConfig, signal }) : undefined;
  progress('Learning project conventions');
  const learned = await discovery.classify({ backend, provider, signal, discovery: discovery.discover({ backend, root, aiprConfig, env: io.env }) });
  const result = await engine.reviewDiff({ backend, provider, diff: collected.diff, aiprConfig, discovery: learned,
    signal, env: io.env, onProgress: progress, investigationForGroup: investigation ? () => investigation.forGroup() : undefined });
  const payload = { collected, result, provider: settings.provider, model, rulesFile };
  io.stdout.write(format === 'json' ? formatJson(payload) : formatText(payload));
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
  if (action === 'scan') return runScan(positional.slice(1), options, paths, io);
  const { backend, root, aiprConfig, rulesFile } = prepare(io);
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
  throw new UsageError('Usage: pullpilot delegate preview|diff|rules');
}

function runScan(positional, options, paths, io) {
  if (positional.length > 1 || paths.length || (positional.length && options.scanPath)) throw new UsageError('Usage: pullpilot scan [path] [--group <id>] [--format text|json]');
  if (options.commit || options.from || options.to || options.timeout || options.audience) throw new UsageError('scan reviews current full files; Git diff targets, --timeout and --audience do not apply.');
  if (options.format && !['text', 'json'].includes(options.format)) throw new UsageError('--format must be text or json.');
  const prepared = prepare(io);
  const result = scan.plan({ ...prepared, cwd: io.cwd, target: options.scanPath || positional[0] || '.', env: io.env });
  const payload = options.group ? scan.group({ ...prepared, ...result, env: io.env, id: options.group }) : result.manifest;
  io.stdout.write(options.format === 'json' ? JSON.stringify(payload, null, 2) + '\n' : scan.formatText(payload));
  return 0;
}

async function runRules(positional, options, io) {
  const usage = 'Usage: pullpilot rules check <path> | rules discover [--check] [--format text|json]';
  if (!((positional[0] === 'check' && positional.length === 2) || (positional[0] === 'discover' && positional.length === 1))) throw new UsageError(usage);
  const format = options.format || 'text';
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
    if (options.investigate && command !== 'review') throw new UsageError('--investigate applies only to review.');
    if (options.check && !(command === 'rules' && rest[0] === 'discover')) throw new UsageError('--check applies only to rules discover.');
    if ((options.startLine !== undefined || options.endLine !== undefined) && !(command === 'context' && rest[0] === 'read')) throw new UsageError('Line ranges apply only to context read.');
    if (command === 'scan') return runScan(rest, options, paths, io);
    if ((options.scanPath || options.group) && !(command === 'delegate' && rest[0] === 'scan')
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
