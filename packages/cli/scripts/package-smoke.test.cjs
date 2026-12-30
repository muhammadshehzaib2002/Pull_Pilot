'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pack, npmCli } = require('./pack.cjs');
const { makeRepo, write } = require('../lib/fixtures.cjs');

test('packed CLI installs outside the checkout and reviews with its own engine and scanner workers', { timeout: 180_000 }, t => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-package-')));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const receipt = pack(path.join(scratch, 'archives'));
  const files = receipt.files.map(file => file.path);
  assert.ok(files.includes('LICENSE'));
  assert.ok(files.includes('CHANGELOG.md'));
  assert.ok(files.includes('lib/scan.cjs'));
  assert.ok(files.includes('lib/investigation.cjs'));
  assert.ok(files.includes('lib/discovery.cjs'));
  assert.ok(files.includes('lib/agents.cjs'));
  assert.ok(files.includes('lib/reports.cjs'));
  assert.ok(files.includes('dist/agent-assets/skills/pull-pilot/SKILL.md'));
  assert.ok(files.includes('dist/agent-assets/rules/pullpilot.mdc'));
  assert.ok(files.includes('dist/engine/services/rule-discovery/index.js'));
  assert.ok(files.includes('dist/engine/services/rule-discovery/patterns.js'));
  assert.ok(files.includes('dist/engine/services/ai/context-sections.js'));
  assert.ok(files.includes('dist/engine/services/security/probes/secrets.js'));
  assert.ok(files.includes('dist/engine/services/security/probes/sast.js'));
  assert.ok(files.includes('dist/engine/services/review-rules/packs.js'));
  assert.ok(files.includes('dist/engine/services/review-rules/language-packs.js'));
  assert.ok(files.includes('dist/engine/services/language-imports.js'));
  assert.ok(files.includes('dist/engine/services/go-imports.js'));
  assert.ok(files.includes('dist/engine/services/jvm-imports.js'));
  assert.ok(files.every(file => !/(?:^|\/)(?:\.env[^/]*|node_modules|\.git|fixtures\.cjs)(?:\/|$)|\.test\.[cm]?js$/.test(file)));
  assert.ok(files.every(file => !file.startsWith('scripts/') && !file.startsWith('apps/')));

  const installRoot = path.join(scratch, 'installation');
  fs.mkdirSync(installRoot);
  // No install hooks, backend build, source checkout, database or provider key.
  execFileSync(process.execPath, [npmCli(), 'install', '--global', '--prefix', installRoot, '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', receipt.archive], {
    cwd: installRoot, encoding: 'utf8', timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
  });
  const { name } = require('../package.json');
  const installed = path.join(installRoot, process.platform === 'win32' ? '' : 'lib', 'node_modules', ...name.split('/'));
  assert.ok(!fs.lstatSync(installed).isSymbolicLink(), 'must install the archive, not a workspace link');
  const shim = path.join(installRoot, process.platform === 'win32' ? '' : 'bin', process.platform === 'win32' ? 'pullpilot.cmd' : 'pullpilot');
  assert.ok(fs.existsSync(shim), 'npm must expose the pullpilot command');
  const bin = path.join(installed, 'bin/pullpilot.cjs');
  const repo = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(repo, {
    'app.js': 'const value = 2;\nmodule.exports = value;\n',
    'keys.js': 'const key = "AKIA' + 'IOSFODNN7EXAMPLE";\n',
    'query.js': 'db.query("SELECT * FROM users WHERE id=" + req.query.id);\n',
    'generated/skip.js': 'IGNORE_THIS_FILE\n',
    '.aipr.yml': 'ignore:\n  - generated/**\nguidelines:\n  - Preserve tenant isolation\n',
  });
  const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', PULLPILOT_BACKEND_DIST: '',
    PULLPILOT_CONFIG_DIR: path.join(scratch, 'config'), PULLPILOT_PROVIDER: 'CLAUDE',
    PULLPILOT_API_KEY: 'fixture-not-a-real-key' };
  const delegatedEnv = { ...env, PULLPILOT_PROVIDER: '', PULLPILOT_API_KEY: '',
    OPENAI_API_KEY: '', GEMINI_API_KEY: '', GOOGLE_API_KEY: '', ANTHROPIC_API_KEY: '',
    XAI_API_KEY: '', GROK_API_KEY: '', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '' };
  const run = args => execFileSync(process.execPath, [bin, ...args], { cwd: repo, env: delegatedEnv, encoding: 'utf8', timeout: 30_000 });
  assert.equal(run(['--version']).trim(), require('../package.json').version);
  assert.match(run(['--help']), /pullpilot review/);
  const integration = JSON.parse(run(['agents', 'install', 'all', '--json']));
  assert.equal(integration.status, 'INSTALLED');
  assert.ok(fs.existsSync(path.join(repo, '.agents/skills/pull-pilot/SKILL.md')));
  const delegated = JSON.parse(run(['delegate', 'review', '--json']));
  assert.equal(delegated.coverage.reviewed, 0);
  assert.ok(delegated.groups.length > 0);
  const read = run(delegated.groups[0].readCommand.slice(1));
  assert.match(read, /^Group 1 of /); assert.match(run(delegated.rulesCommand.slice(1)), /PULL PILOT REVIEW RULES/);
  const reportDirectory = path.join(scratch, 'reports');
  const exported = JSON.parse(run(['scan', '.', '--json', '--markdown', '--output', reportDirectory]));
  assert.equal(exported.coverage.reviewed, 0);
  assert.match(fs.readFileSync(path.join(reportDirectory, 'report.md'), 'utf8'), /Preparation only/);
  const preview = JSON.parse(run(['delegate', 'preview']));
  assert.ok(preview.files.some(file => file.path === 'app.js'));
  assert.ok(!preview.files.some(file => file.path === 'generated/skip.js'));
  assert.match(run(['delegate', 'rules']), /Preserve tenant isolation/);
  const inspected = JSON.parse(run(['rules', 'check', 'src/Main.java', '--format', 'json']));
  assert.equal(inspected.configurationSource, 'working-tree');
  assert.equal(inspected.files[0].path, 'src/Main.java');
  assert.match(run(['delegate', 'diff', '--', 'app.js']), /\+const value = 2/);
  const audit = JSON.parse(run(['scan', '.', '--format', 'json']));
  assert.equal(audit.execution, 'DELEGATED');
  assert.equal(audit.coverage.reviewed, 0);
  const appGroup = audit.groups.find(group => group.paths.includes('app.js'));
  const source = JSON.parse(run(['scan', '.', '--group', appGroup.id, '--format', 'json']));
  assert.match(source.files.find(file => file.path === 'app.js').numberedSource, /1 \| const value = 2/);
  assert.match(source.rules, /including unchanged lines/);
  const context = JSON.parse(run(['context', 'read', 'app.js', '--start-line', '1', '--end-line', '1']));
  assert.equal(context.data.lines[0].text, 'const value = 2;');
  const found = JSON.parse(run(['context', 'find', 'skip.js']));
  assert.deepEqual(found.data.paths, []);

  // Everything above ran without the provider libraries: a default install must not pull them in.
  const manifest = require('../package.json');
  const libraries = Object.keys(manifest.peerDependencies);
  const present = name => [path.join(installed, 'node_modules', name), path.join(installed, '..', name)].some(dir => fs.existsSync(dir));
  for (const name of libraries) assert.ok(!present(name), `${name} must not be installed by default`);
  assert.throws(() => execFileSync(process.execPath, [bin, 'review'], { cwd: repo, env, encoding: 'utf8', timeout: 30_000, stdio: 'pipe' }),
    error => /npm install -g @anthropic-ai\/sdk typescript/.test(error.stderr));
  execFileSync(process.execPath, [npmCli(), 'install', '--global', '--prefix', installRoot, '--ignore-scripts', '--no-audit', '--no-fund',
    ...libraries.map(name => `${name}@${manifest.peerDependencies[name]}`)], { cwd: installRoot, encoding: 'utf8', timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });

  // Exercise the real pipeline with an injected provider, never a remote API.
  const script = `
    const assert = require('node:assert/strict');
    const path = require('node:path');
    const installed = process.argv[1];
    const engine = require(path.join(installed, 'lib/engine.cjs'));
    assert.equal(engine.backendDist(), path.join(installed, 'dist/engine'));
    const backend = engine.loadBackend();
    const language = backend('services/language-imports.js');
    assert.deepEqual(language.inspectFileImports('from shop.pay import pay', 'app.py').specifiers, ['from|shop.pay|pay']);
    assert.deepEqual(language.inspectFileImports('package routes\\nimport "example.com/shop/pay"', 'app.go').specifiers, ['example.com/shop/pay']);
    assert.deepEqual(language.inspectFileImports('import shop.Payment', 'src/Route.kt').specifiers, ['shop.Payment']);
    const resolver = backend('services/review-rules/resolver.js');
    assert.deepEqual(resolver.resolveRules(['schema.prisma'], [], { version: 1, builtin_packs: true, scoped: [] }, [], 'on').files[0].packIds, ['prisma']);
    for (const [file, name] of Object.values(engine.PROVIDER_MODULES)) {
      assert.equal(typeof backend('services/ai/providers/' + file + '.provider.js')[name], 'function');
    }
    const { main } = require(path.join(installed, 'lib/main.cjs'));
    main(['review', '--investigate', '--format', 'json'], {
      env: process.env, cwd: process.cwd(), stdout: process.stdout, stderr: process.stderr,
      createProvider: () => ({ analyzeCode: async (_diff, _rules, _context, options) => {
        const context = await options.investigation.execute('read_file', { path: 'app.js' }, options.signal);
        assert.match(context.content, /const value = 2/);
        options.investigation.onComplete({ version: 1, status: 'COMPLETE', requests: 2, toolCalls: 1, reasons: [] });
        return [];
      } }),
    }).then(code => { process.exitCode = code; });
  `;
  const result = JSON.parse(execFileSync(process.execPath, ['-e', script, installed], {
    cwd: repo, env, encoding: 'utf8', timeout: 30_000, maxBuffer: 4 * 1024 * 1024,
  }));
  assert.equal(result.coverage.status, 'COMPLETE');
  assert.equal(result.failures.length, 0);
  assert.ok(result.findings.some(finding => finding.source === 'SECRETS' && finding.filePath === 'keys.js'));
  assert.ok(result.findings.some(finding => finding.source === 'SAST' && finding.filePath === 'query.js'));
  assert.ok(!result.checks.some(check => check.status === 'DEGRADED'), 'both packaged scanner workers must complete');
});
