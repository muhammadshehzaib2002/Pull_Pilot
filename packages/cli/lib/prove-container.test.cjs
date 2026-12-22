'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const prove = require('./prove.cjs');
const pc = require('./prove-container.cjs');
const { main, parseArgs } = require('./main.cjs');

// Own temp root: prove.test.cjs counts leftovers in os.tmpdir(), so these tests must not use it for copies.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-container-test-'));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const tmp = () => fs.mkdtempSync(path.join(ROOT, 'd-'));

/** A fake `docker` executable: logs every call as JSON lines; behaviour comes from DOCKER_FAKE_* env vars. */
function fakeDocker(dir) {
  const bin = path.join(dir, 'docker');
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.DOCKER_FAKE_LOG, JSON.stringify({ args, env: Object.keys(process.env) }) + '\\n');
const present = (process.env.DOCKER_FAKE_IMAGES || '').split(',');
if (args[0] === 'info') { if (process.env.DOCKER_FAKE_DOWN) { console.error('Cannot connect to the Docker daemon at unix:///x'); process.exit(1); } console.log('27.0.1'); process.exit(0); }
if (args[0] === 'image') process.exit(present.includes(args[2]) ? 0 : 1);
if (args[0] === 'pull') { fs.appendFileSync(process.env.DOCKER_FAKE_LOG + '.pulled', args[1] + '\\n'); process.exit(0); }
if (args[0] === 'kill' || args[0] === 'rm') process.exit(0);
if (args[0] === 'run') {
  const mode = process.env.DOCKER_FAKE_RUN || 'pass';
  if (mode === 'hang') setInterval(() => {}, 1000);
  else if (mode === 'fail') { console.log('AssertionError: expected 3 got 2'); process.exit(1); }
  else { console.log('ok'); process.exit(0); }
} else process.exit(0);
`, { mode: 0o755 });
  return bin;
}
const calls = log => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const reader = files => async p => files[p] ?? null;
const finding = { filePath: 'src/add.js', lineNumber: 1, priority: 'HIGH', issue: 'add is wrong' };
const draft = content => async () => ({ content });

function setup(extraEnv = {}) {
  const dir = tmp(); const log = path.join(dir, 'log.jsonl'); const docker = fakeDocker(dir);
  const env = { PATH: process.env.PATH, DOCKER_FAKE_LOG: log, DOCKER_FAKE_IMAGES: Object.values(pc.IMAGES).join(','), SECRET_TOKEN: 'leak-me', AWS_SECRET_ACCESS_KEY: 'leak-me-too', ...extraEnv };
  return { dir, log, docker, env };
}
const flag = (args, name) => args[args.indexOf(name) + 1];

test('docker run argv carries every hardening flag and only the allowed mounts', () => {
  const args = pc.buildRunArgs({ name: 'pullpilot-prove-abc', image: 'node:x', copyDir: '/t/copy', scratchDir: '/t/scratch', modulesDir: '/p/node_modules', command: ['node', '--test', 'a.test.cjs'], user: { uid: 501, gid: 20 } });
  assert.equal(args[0], 'run');
  assert.ok(args.includes('--rm'));
  assert.equal(flag(args, '--name'), 'pullpilot-prove-abc');
  assert.equal(flag(args, '--network'), 'none');
  assert.equal(flag(args, '--pull'), 'never');
  assert.ok(args.includes('--read-only'));
  assert.match(flag(args, '--tmpfs'), /^\/tmp:rw,exec,nosuid,nodev,size=\d+m$/);
  assert.equal(flag(args, '--cap-drop'), 'ALL');
  assert.equal(flag(args, '--security-opt'), 'no-new-privileges');
  assert.ok(Number(flag(args, '--pids-limit')) > 0);
  assert.ok(flag(args, '--memory')); assert.ok(flag(args, '--memory-swap')); assert.ok(flag(args, '--cpus'));
  assert.equal(flag(args, '--user'), '501:20');
  assert.equal(flag(args, '--workdir'), '/work');
  for (const banned of ['--privileged', '--cap-add', '--net', '--network=host', '--pid', '--ipc', '--device', '--volumes-from', '--env-file', '-v', '--volume', '--userns']) assert.ok(!args.includes(banned), banned);
  assert.ok(!args.some(a => /docker\.sock|^host$/.test(a)));
  const mounts = args.flatMap((a, i) => (a === '--mount' ? [args[i + 1]] : []));
  assert.deepEqual(mounts, ['type=bind,src=/t/copy,dst=/work,readonly', 'type=bind,src=/t/scratch,dst=/scratch', 'type=bind,src=/p/node_modules,dst=/work/node_modules,readonly']);
  assert.ok(args.indexOf('node:x') > args.lastIndexOf('--env'));
  assert.deepEqual(args.slice(args.indexOf('node:x')), ['node:x', 'node', '--test', 'a.test.cjs']);
  assert.equal(pc.buildRunArgs({ name: 'n', image: 'i', copyDir: '/c', scratchDir: '/s', command: ['x'], user: { uid: 1, gid: 1 } }).filter(a => a === '--mount').length, 2);
});

test('only explicit variables enter the container, never host variables', () => {
  const args = pc.buildRunArgs({ name: 'n', image: 'i', copyDir: '/c', scratchDir: '/s', command: ['x'], user: { uid: 1, gid: 1 } });
  const envs = args.flatMap((a, i) => (a === '--env' ? [args[i + 1]] : []));
  assert.ok(envs.length > 0 && envs.every(e => /^[A-Za-z_]+=/.test(e)));
  assert.ok(!envs.some(e => /TOKEN|SECRET|KEY|PASSWORD|AWS|ANTHROPIC|OPENAI/i.test(e)));
  assert.ok(envs.includes('HOME=/scratch/home'));
  const cli = pc.dockerCliEnv({ PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'x', SECRET_TOKEN: 'y', DOCKER_HOST: 'unix:///d' });
  assert.deepEqual(Object.keys(cli).sort(), ['DOCKER_HOST', 'HOME', 'PATH']);
});

test('container names are unique, the user is never root, and host node becomes plain node', () => {
  assert.notEqual(pc.uniqueName(), pc.uniqueName());
  assert.match(pc.uniqueName(), /^pullpilot-prove-[0-9a-f]{16}$/);
  assert.deepEqual(pc.containerUser({ uid: 0, gid: 0 }), { uid: 65534, gid: 65534, mapped: false });
  assert.deepEqual(pc.containerUser({ uid: 501, gid: 20 }), { uid: 501, gid: 20, mapped: true });
  assert.deepEqual(pc.containerCommand({ command: [process.execPath, '--test', 'x'] }), ['node', '--test', 'x']);
  assert.deepEqual(pc.containerCommand({ command: ['npx', '--no-install', 'jest'] }), ['npx', '--no-install', 'jest']);
});

test('runners map to node, python and go images, with an env override', () => {
  for (const [framework, kind] of [['jest', 'node'], ['vitest', 'node'], ['node:test', 'node'], ['pytest', 'python'], ['python', 'python'], ['go test', 'go']]) assert.equal(pc.imageKind({ framework }), kind, framework);
  assert.equal(pc.imageKind({ framework: 'mystery' }), null);
  for (const image of Object.values(pc.IMAGES)) assert.match(image, /^[a-z]+:[\w.-]+$/, 'pinned by a tag, never :latest');
  assert.ok(!Object.values(pc.IMAGES).some(i => /latest/.test(i)));
  assert.equal(pc.resolveImage('node', {}), pc.IMAGES.node);
  assert.equal(pc.resolveImage('python', { PULLPILOT_PROVE_IMAGE_PYTHON: 'my/py:1' }), 'my/py:1');
});

test('doctor reports a missing docker, a stopped daemon, missing images and prints the pull commands', () => {
  const none = pc.doctor({ docker: path.join(tmp(), 'no-such-docker'), env: { PATH: process.env.PATH } });
  assert.equal(none.docker.installed, false); assert.equal(none.ready, false);
  assert.match(pc.formatDoctor(none), /not installed/);
  const s = setup({ DOCKER_FAKE_DOWN: '1' });
  const down = pc.doctor({ docker: s.docker, env: s.env });
  assert.deepEqual([down.docker.installed, down.docker.reachable, down.ready], [true, false, false]);
  assert.match(pc.formatDoctor(down), /not reachable|NOT usable/);
  const some = setup({ DOCKER_FAKE_IMAGES: pc.IMAGES.node });
  const report = pc.doctor({ docker: some.docker, env: some.env });
  assert.deepEqual(report.images.map(i => [i.kind, i.present]), [['node', true], ['python', false], ['go', false]]);
  const text = pc.formatDoctor(report);
  assert.match(text, new RegExp(`docker pull ${pc.IMAGES.python}`)); assert.match(text, new RegExp(`docker pull ${pc.IMAGES.go}`));
  assert.doesNotMatch(text, new RegExp(`docker pull ${pc.IMAGES.node}`));
  assert.match(text, /tags only/);
  const ready = setup(); assert.equal(pc.doctor({ docker: ready.docker, env: ready.env }).ready, true);
});

test('prove doctor works from the CLI: text, json, exit code, bad usage', async () => {
  const s = setup(); const prev = process.env.PATH;
  const out = { stdout: '', stderr: '' };
  const io = { cwd: process.cwd(), env: { ...s.env, PATH: `${s.dir}${path.delimiter}${prev}` }, stdout: { write: x => { out.stdout += x; } }, stderr: { write: x => { out.stderr += x; }, isTTY: false } };
  assert.equal(await main(['prove', 'doctor', '--json'], io), 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).ready, true);
  out.stdout = ''; assert.equal(await main(['prove', 'doctor'], { ...io, env: { ...io.env, DOCKER_FAKE_DOWN: '1' } }), 1);
  assert.match(out.stdout, /docker pull/);
  assert.equal(await main(['prove', 'nope'], io), 2);
});

test('auto falls back to process with a warning; container refuses; process and none never touch docker', () => {
  const s = setup({ DOCKER_FAKE_DOWN: '1' }); const warnings = [];
  const runner = { framework: 'node:test' };
  const auto = pc.createSandbox({ mode: 'auto', docker: s.docker, env: s.env, onWarn: w => warnings.push(w) });
  assert.equal(auto.decide(runner).kind, 'process'); auto.decide(runner);
  assert.equal(warnings.length, 1, 'warned once');
  assert.match(warnings[0], /READ your files/);
  assert.equal(warnings[0].trim().split('\n').length, 1, 'one line');
  const strict = pc.createSandbox({ mode: 'container', docker: s.docker, env: s.env });
  assert.deepEqual([strict.decide(runner).kind, /not reachable/.test(strict.decide(runner).reason)], ['refuse', true]);
  const before = calls(s.log).length;
  assert.equal(pc.createSandbox({ mode: 'process', docker: s.docker, env: s.env }).decide(runner).kind, 'process');
  assert.equal(pc.createSandbox({ mode: 'none', docker: s.docker, env: s.env }).decide(runner).kind, 'none');
  assert.equal(calls(s.log).length, before);
  assert.throws(() => pc.normalizeSandbox('bogus'), /auto, container, process, none/);
});

test('a missing image is never pulled implicitly; --prove-pull opts in', () => {
  const s = setup({ DOCKER_FAKE_IMAGES: '' }); const warnings = [];
  const runner = { framework: 'go test' };
  const noPull = pc.createSandbox({ mode: 'auto', docker: s.docker, env: s.env, onWarn: w => warnings.push(w) });
  assert.equal(noPull.decide(runner).kind, 'process');
  assert.match(warnings[0], new RegExp(`docker pull ${pc.IMAGES.go}`));
  assert.ok(!calls(s.log).some(c => c.args[0] === 'pull'));
  assert.equal(pc.createSandbox({ mode: 'container', docker: s.docker, env: s.env }).decide(runner).kind, 'refuse');
  // With --prove-pull the fake pulls but still reports the image absent, so we only assert that pull was asked for.
  pc.createSandbox({ mode: 'container', pull: true, docker: s.docker, env: s.env }).decide(runner);
  assert.ok(calls(s.log).some(c => c.args[0] === 'pull' && c.args[1] === pc.IMAGES.go));
});

async function proveWith(s, { mode = 'container', run = 'pass', files, generate, timeoutMs = 20_000, allowNoIsolation = false, exec } = {}) {
  s.env.DOCKER_FAKE_RUN = run;
  const sandbox = pc.createSandbox({ mode, docker: s.docker, env: s.env, exec: exec ?? prove.execLimited, dockerCall: async args => spawnSync(s.docker, args, { env: s.env }) });
  const out = await prove.proveFinding({ finding, sandbox, generate: generate ?? draft("assert.equal(1, 2)\n"), allowNoIsolation, timeoutMs, tmpRoot: ROOT, env: s.env, root: s.dir,
    readFile: reader(files ?? { 'src/add.js': 'exports.add = (a, b) => a - b;\n' }) });
  return out;
}

test('a container run reports sandbox=container, verdicts follow the exit code, no host env reaches docker', async () => {
  const s = setup();
  const failed = await proveWith(s, { run: 'fail' });
  assert.equal(failed.verdict, 'VERIFIED', failed.output); assert.equal(failed.sandbox, 'container'); assert.equal(failed.isolation, 'docker'); assert.equal(failed.image, pc.IMAGES.node);
  const passed = await proveWith(s, { run: 'pass' });
  assert.equal(passed.verdict, 'REFUTED');
  const run = calls(s.log).filter(c => c.args[0] === 'run').pop();
  assert.ok(!run.env.includes('SECRET_TOKEN') && !run.env.includes('AWS_SECRET_ACCESS_KEY'), 'docker CLI did not inherit secrets');
  const mounts = run.args.flatMap((a, i) => (a === '--mount' ? [run.args[i + 1]] : []));
  assert.ok(mounts.length === 2 || mounts.length === 3);
  assert.ok(mounts.every(m => !m.includes(os.homedir())), 'no home mount');
  assert.equal(fs.lstatSync(path.join(path.dirname(mounts[0].split('src=')[1].split(',')[0]), '.')).isDirectory(), true);
});

test('node_modules is a mounted path, never a symlink into the host tree', async () => {
  const s = setup(); const root = tmp(); fs.mkdirSync(path.join(root, 'node_modules'));
  s.env.DOCKER_FAKE_RUN = 'pass'; let seen;
  const exec = async o => { const copy = o.command[o.command.indexOf('--mount') + 1].split('src=')[1].split(',')[0]; seen = fs.lstatSync(path.join(copy, 'node_modules')); return prove.execLimited(o); };
  const sandbox = pc.createSandbox({ mode: 'container', docker: s.docker, env: s.env });
  const pkg = JSON.stringify({ devDependencies: { jest: '1' } });
  const out = await prove.proveFinding({ finding, sandbox, root, exec, tmpRoot: ROOT, env: s.env, generate: draft('x\n'), readFile: reader({ 'src/add.js': 'x', 'package.json': pkg }) });
  assert.equal(out.framework, 'jest');
  assert.equal(seen.isSymbolicLink(), false); assert.equal(seen.isDirectory(), true);
  const run = calls(s.log).filter(c => c.args[0] === 'run').pop();
  assert.ok(run.args.includes(`type=bind,src=${fs.realpathSync(path.join(root, 'node_modules'))},dst=/work/node_modules,readonly`));
});

test('a hang is killed at the timeout and the container is force-removed under its own name', async () => {
  const s = setup();
  const out = await proveWith(s, { run: 'hang', timeoutMs: 700 });
  assert.equal(out.verdict, 'UNVERIFIABLE'); assert.match(out.reason, /time limit/);
  const all = calls(s.log);
  const name = flag(all.find(c => c.args[0] === 'run').args, '--name');
  assert.ok(all.some(c => c.args[0] === 'kill' && c.args[1] === name), 'docker kill');
  assert.ok(all.some(c => c.args[0] === 'rm' && c.args[1] === '-f' && c.args[2] === name), 'docker rm -f');
  const again = await proveWith(s, { run: 'hang', timeoutMs: 500 });
  const names = calls(s.log).filter(c => c.args[0] === 'run').map(c => flag(c.args, '--name'));
  assert.equal(new Set(names).size, names.length); assert.equal(again.verdict, 'UNVERIFIABLE');
});

test('container mode refuses to run when docker is down, and nothing is executed', async () => {
  const s = setup({ DOCKER_FAKE_DOWN: '1' });
  const out = await proveWith(s, { mode: 'container' });
  assert.equal(out.verdict, 'UNVERIFIABLE'); assert.match(out.reason, /--prove-sandbox container/);
  assert.ok(!calls(s.log).some(c => c.args[0] === 'run'));
});

test('auto with docker down runs at process level and says so; none needs the explicit opt-in', async () => {
  const s = setup({ DOCKER_FAKE_DOWN: '1' });
  const gen = draft("const assert = require('node:assert'); assert.strictEqual(1, 2);\n");
  const files = { 'src/add.js': 'exports.add = (a, b) => a - b;\n' };
  const auto = await proveWith(s, { mode: 'auto', allowNoIsolation: true, generate: gen, files });
  assert.ok(['process', 'none'].includes(auto.sandbox), auto.sandbox); assert.equal(auto.verdict, 'VERIFIED', auto.output);
  const guarded = await proveWith(s, { mode: 'none', generate: gen, files });
  assert.match(guarded.reason, /--prove-allow-no-isolation/);
  const none = await proveWith(s, { mode: 'none', allowNoIsolation: true, generate: gen, files });
  assert.equal(none.sandbox, 'none'); assert.equal(none.verdict, 'VERIFIED');
});

test('proof output names the sandbox and the run summary counts them', async () => {
  const { formatText } = require('./format.cjs');
  const s = setup();
  const result = { findings: [{ ...finding }], possible: [], failures: [], includedFiles: ['src/add.js'], ignoredFiles: [] };
  const sandbox = pc.createSandbox({ mode: 'container', docker: s.docker, env: s.env });
  s.env.DOCKER_FAKE_RUN = 'fail';
  await prove.proveFindings({ result, sandbox, tmpRoot: ROOT, generate: draft('x\n'), env: s.env, root: s.dir, readFile: reader({ 'src/add.js': 'x' }) });
  assert.deepEqual(result.proof.sandboxes, { container: 1, process: 0, none: 0 });
  const text = formatText({ collected: { mode: 'workspace' }, result, provider: 'p', model: 'm', rulesFile: null });
  assert.match(text, /\[sandbox: container\]/); assert.match(text, /Sandbox: container 1\./);
});

test('CLI flags: --prove-sandbox and --prove-pull parse, validate and need --prove', async () => {
  const { options } = parseArgs(['review', '--prove', '--prove-sandbox', 'container', '--prove-pull']);
  assert.deepEqual([options.proveSandbox, options.provePull], ['container', true]);
  const run = async argv => { const out = { stderr: '' }; const code = await main(argv, { cwd: process.cwd(), env: {}, stdout: { write() {} }, stderr: { write: x => { out.stderr += x; }, isTTY: false } }); return [code, out.stderr]; };
  assert.equal((await run(['scan', '--prove-sandbox', 'auto']))[0], 2);
  assert.match((await run(['review', '--prove-pull']))[1], /need --prove/);
  const bad = await run(['review', '--prove', '--prove-sandbox', 'bogus']);
  assert.equal(bad[0], 2);
});

// ---- Real Docker integration: runs only when a daemon answers and the node image is already present. ----
const dockerUp = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 15_000 });
const daemon = !dockerUp.error && dockerUp.status === 0;
const imagePresent = daemon && pc.imagePresent({ image: pc.IMAGES.node });
const skipReason = !daemon ? 'SKIPPED: the Docker daemon is not running or not installed (docker info failed)' : !imagePresent ? `SKIPPED: image ${pc.IMAGES.node} is not present (docker pull ${pc.IMAGES.node})` : false;
if (skipReason) console.log(`# container integration tests ${skipReason}`);

function realRun(testSource, { timeoutMs = 60_000, extraFiles = {} } = {}) {
  const copy = fs.mkdtempSync(path.join(ROOT, 'int-copy-')); const scratch = pc.makeScratch(ROOT);
  fs.writeFileSync(path.join(copy, 't.test.cjs'), testSource);
  for (const [n, c] of Object.entries(extraFiles)) fs.writeFileSync(path.join(copy, n), c);
  if (!pc.containerUser().mapped) fs.chmodSync(copy, 0o755);
  const sandbox = pc.createSandbox({ mode: 'container' });
  return sandbox.run({ image: pc.IMAGES.node, runner: { framework: 'node:test', command: ['node', '--test', 't.test.cjs'] }, copyDir: fs.realpathSync(copy), scratchDir: fs.realpathSync(scratch), timeoutMs, outputBytes: 16_384, exec: prove.execLimited })
    .finally(() => { fs.rmSync(copy, { recursive: true, force: true }); fs.rmSync(scratch, { recursive: true, force: true }); });
}
const T = body => `const t = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const net = require('node:net');\n${body}\n`;

test('docker: passing and failing tests', { skip: skipReason }, async () => {
  assert.equal((await realRun(T("t('ok', () => assert.equal(1, 1));"))).exitCode, 0);
  const bad = await realRun(T("t('bad', () => assert.equal(1, 2));"));
  assert.notEqual(bad.exitCode, 0); assert.match(bad.output, /AssertionError/);
});

test('docker: an infinite loop is killed and the container is gone afterwards', { skip: skipReason }, async () => {
  const run = await realRun(T("t('loop', () => { while (true) {} });"), { timeoutMs: 4000 });
  assert.equal(run.timedOut, true);
  const ps = spawnSync('docker', ['ps', '-a', '--filter', `name=${run.containerName}`, '--format', '{{.Names}}'], { encoding: 'utf8' });
  assert.equal(ps.stdout.trim(), '');
});

test('docker: a canary file outside the mount cannot be read', { skip: skipReason }, async () => {
  const canaryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-canary-')); const canary = path.join(canaryDir, 'canary.txt');
  fs.writeFileSync(canary, 'TOP-SECRET-CANARY');
  try {
    const run = await realRun(T(`t('read', () => { assert.throws(() => fs.readFileSync(${JSON.stringify(canary)}, 'utf8')); });`));
    assert.equal(run.exitCode, 0, run.output); assert.doesNotMatch(run.output, /TOP-SECRET-CANARY/);
  } finally { fs.rmSync(canaryDir, { recursive: true, force: true }); }
});

test('docker: no network, no writes outside scratch and /tmp, source is read-only', { skip: skipReason }, async () => {
  const net = await realRun(T("t('net', async () => { await new Promise((res, rej) => { const s = net.connect({ host: '1.1.1.1', port: 80, timeout: 3000 }); s.on('connect', () => rej(new Error('NETWORK REACHED'))); s.on('error', () => res()); s.on('timeout', () => { s.destroy(); res(); }); }); });"));
  assert.equal(net.exitCode, 0, net.output);
  const fsRun = await realRun(T(`t('writes', () => {
    assert.throws(() => fs.writeFileSync('/etc/pp-write', 'x'));
    assert.throws(() => fs.writeFileSync('/work/pp-write', 'x'));
    fs.writeFileSync('/scratch/ok', 'x'); fs.writeFileSync('/tmp/ok', 'x');
  });`));
  assert.equal(fsRun.exitCode, 0, fsRun.output);
});
