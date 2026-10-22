'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** Throwaway repository with one commit; removed when the test ends. */
function makeRepo(t, files = { 'README.md': '# demo\n' }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-cli-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  run(dir, ['init', '-q', '-b', 'main']);
  run(dir, ['config', 'user.email', 'test@example.invalid']);
  run(dir, ['config', 'user.name', 'Test']);
  run(dir, ['config', 'commit.gpgsign', 'false']);
  if (Object.keys(files).length) { write(dir, files); commitAll(dir, 'initial'); }
  return dir;
}

function run(dir, args) {
  const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function write(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
}

function commitAll(dir, message) {
  run(dir, ['add', '-A']);
  run(dir, ['commit', '-q', '-m', message]);
  return run(dir, ['rev-parse', 'HEAD']);
}

/** Captures what a command writes, for asserting on stdout and stderr. */
function sink() {
  const chunks = [];
  return { write: chunk => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

function tempConfigDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

module.exports = { makeRepo, run, write, commitAll, sink, tempConfigDir };
