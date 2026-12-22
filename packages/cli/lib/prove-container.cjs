'use strict';

// Docker sandbox for `review --prove`: the model-written test runs in a container that can see only
// the temporary copy. Best-effort hardening, not a security boundary against a determined attacker.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SANDBOX_MODES = ['auto', 'container', 'process', 'none'];
// Tags only: digests cannot be verified offline, so images are pinned by tag, never by digest.
const IMAGES = { node: 'node:22-bookworm-slim', python: 'python:3.12-slim-bookworm', go: 'golang:1.23-bookworm' };
const IMAGE_ENV = { node: 'PULLPILOT_PROVE_IMAGE_NODE', python: 'PULLPILOT_PROVE_IMAGE_PYTHON', go: 'PULLPILOT_PROVE_IMAGE_GO' };
const KIND_LABEL = { node: 'jest, vitest, node:test', python: 'pytest, plain asserts', go: 'go test' };
const RESOURCE = { pids: 256, memory: '1g', cpus: '2', tmpfs: '/tmp:rw,exec,nosuid,nodev,size=256m' };
const NOBODY = 65534;

function normalizeSandbox(value) {
  const mode = value ?? 'auto';
  if (!SANDBOX_MODES.includes(mode)) throw new Error(`--prove-sandbox must be one of ${SANDBOX_MODES.join(', ')}.`);
  return mode;
}

/** Which image family a planned runner needs. */
function imageKind(runner) {
  if (['jest', 'vitest', 'node:test'].includes(runner.framework)) return 'node';
  if (['pytest', 'python'].includes(runner.framework)) return 'python';
  if (runner.framework === 'go test') return 'go';
  return null;
}

/** Image for a kind; PULLPILOT_PROVE_IMAGE_<KIND> overrides it (for a image that already has pytest, say). */
function resolveImage(kind, env = {}) { return (env[IMAGE_ENV[kind]] || '').trim() || IMAGES[kind]; }

/** The runner command as the container sees it: the host's node path becomes plain `node`. */
function containerCommand(runner) { return runner.command.map((part, i) => (i === 0 && part === process.execPath ? 'node' : part)); }

/** Environment inside the container: explicit values only; nothing is inherited from the host. */
function containerEnv() {
  return { HOME: '/scratch/home', TMPDIR: '/tmp', CI: '1', NODE_ENV: 'test', LANG: 'C.UTF-8', NO_COLOR: '1', PYTHONDONTWRITEBYTECODE: '1',
    npm_config_cache: '/scratch/.npm', GOCACHE: '/tmp/gocache', GOPROXY: 'off', GOFLAGS: '-mod=readonly' };
}

const uniqueName = () => `pullpilot-prove-${crypto.randomBytes(8).toString('hex')}`;

/** Non-root user for the container: the host user (so mounts stay readable), or `nobody` when that would be root. */
function containerUser(ids = {}) {
  const uid = ids.uid ?? (typeof process.getuid === 'function' ? process.getuid() : NOBODY);
  const gid = ids.gid ?? (typeof process.getgid === 'function' ? process.getgid() : NOBODY);
  return uid > 0 && gid > 0 ? { uid, gid, mapped: true } : { uid: NOBODY, gid: NOBODY, mapped: false };
}

/**
 * The exact `docker run` argv. Mounts: the copy (read-only), a scratch dir (writable) and, for
 * jest/vitest, the project's node_modules (read-only) over the empty node_modules folder in the copy.
 */
function buildRunArgs({ name, image, copyDir, scratchDir, modulesDir, command, user, limits = RESOURCE }) {
  const mount = (src, dst, ro) => ['--mount', `type=bind,src=${src},dst=${dst}${ro ? ',readonly' : ''}`];
  return ['run', '--rm', '--name', name, '--pull', 'never', '--network', 'none', '--read-only', '--tmpfs', limits.tmpfs,
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', String(limits.pids), '--memory', limits.memory, '--memory-swap', limits.memory, '--cpus', limits.cpus,
    '--user', `${user.uid}:${user.gid}`, '--workdir', '/work',
    ...mount(copyDir, '/work', true), ...mount(scratchDir, '/scratch', false), ...(modulesDir ? mount(modulesDir, '/work/node_modules', true) : []),
    ...Object.entries(containerEnv()).flatMap(([k, v]) => ['--env', `${k}=${v}`]), image, ...command];
}

/** Environment for the docker CLI process itself (it needs to find the daemon); the test never sees it. */
function dockerCliEnv(base = process.env) {
  const env = {};
  for (const key of Object.keys(base)) if (['PATH', 'HOME', 'XDG_RUNTIME_DIR'].includes(key) || key.startsWith('DOCKER_')) env[key] = base[key];
  if (!env.PATH && process.env.PATH) env.PATH = process.env.PATH;
  return env;
}

/** Runs the command in a container and returns the same shape as execLimited. Force-removes the container on overrun. */
async function runInContainer({ docker = 'docker', image, runner, copyDir, scratchDir, modulesDir, timeoutMs, outputBytes, exec, dockerCall, env = process.env, ids, name = uniqueName() }) {
  const args = buildRunArgs({ name, image, copyDir, scratchDir, modulesDir, command: containerCommand(runner), user: containerUser(ids) });
  const run = await exec({ command: [docker, ...args], cwd: copyDir, env: dockerCliEnv(env), timeoutMs, outputBytes });
  if (run.timedOut || run.exitCode === null) {
    try { await dockerCall(['kill', name]); } catch { /* may already be gone */ }
    try { await dockerCall(['rm', '-f', name]); } catch { /* --rm may have won the race */ }
  }
  return { ...run, containerName: name };
}

function defaultDockerCall(docker, env) {
  return async args => spawnSync(docker, args, { env: dockerCliEnv(env), encoding: 'utf8', timeout: 20_000 });
}

/** Is Docker installed and is the daemon reachable? Never throws. */
function probeDocker({ docker = 'docker', env = process.env, spawn = spawnSync } = {}) {
  const r = spawn(docker, ['info', '--format', '{{.ServerVersion}}'], { env: dockerCliEnv(env), encoding: 'utf8', timeout: 15_000 });
  if (r.error) return { installed: r.error.code !== 'ENOENT', reachable: false, error: r.error.code === 'ENOENT' ? 'Docker is not installed (no `docker` command).' : `Docker could not be run: ${r.error.code || r.error.message}` };
  if (r.status !== 0) return { installed: true, reachable: false, error: `The Docker daemon is not reachable (is Docker running?): ${String(r.stderr || '').trim().split('\n')[0].slice(0, 160)}` };
  return { installed: true, reachable: true, version: String(r.stdout || '').trim() };
}

function imagePresent({ docker = 'docker', image, env = process.env, spawn = spawnSync }) {
  return spawn(docker, ['image', 'inspect', image], { env: dockerCliEnv(env), encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] }).status === 0;
}

/** `pullpilot prove doctor`: Docker status, which images exist, the exact pull commands. */
function doctor({ docker = 'docker', env = process.env, spawn = spawnSync } = {}) {
  const status = probeDocker({ docker, env, spawn });
  const images = Object.keys(IMAGES).map(kind => {
    const image = resolveImage(kind, env);
    return { kind, image, runners: KIND_LABEL[kind], present: status.reachable ? imagePresent({ docker, image, env, spawn }) : null, pull: `docker pull ${image}`, overridden: image !== IMAGES[kind] };
  });
  return { docker: status, images, ready: status.reachable && images.every(i => i.present), pinned: 'tags only (digests are not pinned: they cannot be verified offline)' };
}

function formatDoctor(report) {
  const d = report.docker;
  const lines = ['Pull Pilot prove: container sandbox check', '',
    d.reachable ? `Docker: ready (server ${d.version || 'unknown version'})` : `Docker: NOT usable. ${d.error}`, '', 'Images (each is only used for the file types listed):'];
  for (const i of report.images) lines.push(`  ${i.present ? 'present' : i.present === null ? 'unknown' : 'missing'}  ${i.image}  (${i.runners})${i.overridden ? '  [override]' : ''}`);
  const missing = report.images.filter(i => i.present !== true);
  if (missing.length) lines.push('', d.reachable ? 'Pull what you need (Pull Pilot never pulls on its own unless you pass --prove-pull):' : 'Once Docker is running, pull what you need:', ...missing.map(i => `  ${i.pull}`));
  lines.push('', `Pinning: ${report.pinned}.`, report.ready ? 'Ready: --prove-sandbox auto will use containers.' : 'Not fully ready: with the default --prove-sandbox auto, tests whose image is missing fall back to process-level isolation (files readable); --prove-sandbox container refuses instead.');
  return lines.join('\n') + '\n';
}

/**
 * Chooses and runs the sandbox for a whole `--prove` run. `decide(runner)` answers per finding:
 * {kind:'container', image} | {kind:'process', warning?} | {kind:'none'} | {kind:'refuse', reason}.
 */
function createSandbox({ mode = 'auto', pull = false, docker = 'docker', env = process.env, spawn = spawnSync, onWarn = () => {}, exec, dockerCall } = {}) {
  const policy = normalizeSandbox(mode);
  let daemon; const images = new Map(); const warned = new Set();
  const warnOnce = message => { if (!warned.has(message)) { warned.add(message); onWarn(message); } };
  const daemonState = () => (daemon ??= probeDocker({ docker, env, spawn }));
  const ensureImage = image => {
    if (!images.has(image)) {
      let present = imagePresent({ docker, image, env, spawn });
      if (!present && pull) {
        warnOnce(`• --prove-pull: pulling ${image} (docker pull ${image}).\n`);
        present = spawn(docker, ['pull', image], { env: dockerCliEnv(env), encoding: 'utf8', timeout: 600_000 }).status === 0 && imagePresent({ docker, image, env, spawn });
      }
      images.set(image, present);
    }
    return images.get(image);
  };
  const decide = runner => {
    if (policy === 'process') return { kind: 'process' };
    if (policy === 'none') return { kind: 'none' };
    const kind = imageKind(runner);
    const state = daemonState();
    const fallback = reason => {
      if (policy === 'container') return { kind: 'refuse', reason: `--prove-sandbox container: ${reason} Nothing was run.` };
      warnOnce(`• --prove: ${reason} Falling back to process-level isolation: the test could READ your files. Run \`pullpilot prove doctor\` to fix this.\n`);
      return { kind: 'process', fellBack: true };
    };
    if (!state.reachable) return fallback(state.error);
    if (!kind) return fallback('No container image for this test runner.');
    const image = resolveImage(kind, env);
    if (!ensureImage(image)) return fallback(`The image ${image} is not present (docker pull ${image}, or pass --prove-pull).`);
    return { kind: 'container', image };
  };
  const run = args => runInContainer({ docker, env, exec, dockerCall: dockerCall ?? defaultDockerCall(docker, env), ...args });
  return { mode: policy, decide, run };
}

/** Makes the throwaway scratch dir (the only writable place besides /tmp). */
function makeScratch(parent, user = containerUser()) {
  const dir = fs.mkdtempSync(require('node:path').join(parent, 'pullpilot-scratch-'));
  fs.mkdirSync(require('node:path').join(dir, 'home'), { recursive: true });
  if (!user.mapped) { fs.chmodSync(dir, 0o777); fs.chmodSync(require('node:path').join(dir, 'home'), 0o777); }
  return dir;
}

module.exports = { SANDBOX_MODES, IMAGES, IMAGE_ENV, RESOURCE, normalizeSandbox, imageKind, resolveImage, containerCommand, containerEnv, containerUser, buildRunArgs, dockerCliEnv,
  runInContainer, probeDocker, imagePresent, doctor, formatDoctor, createSandbox, makeScratch, uniqueName };
