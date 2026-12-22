'use strict';

const fs = require('node:fs');
const path = require('node:path');
const git = require('./git.cjs');

const MARKER = '# pullpilot-hook v1';
const BACKUP_SUFFIX = '.pullpilot-backup';
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const EXIT_FINDINGS = 3;

class HookError extends Error {}

const isCI = env => Boolean(env.CI && env.CI !== 'false' && env.CI !== '0');

/** The pre-commit script. It blocks only on the review's findings exit code; every other outcome lets the commit through. */
function script({ failOn, seconds, cliPath }) {
  return `#!/bin/sh
${MARKER} (managed by \`pullpilot hook install\`; remove with \`pullpilot hook uninstall\`)
# Skip in CI, or when PULLPILOT_SKIP is set. \`git commit --no-verify\` skips all hooks.
[ -n "$CI" ] && [ "$CI" != "false" ] && [ "$CI" != "0" ] && exit 0
[ -n "$PULLPILOT_SKIP" ] && exit 0
if command -v pullpilot >/dev/null 2>&1; then
  set -- pullpilot
elif [ -f ${shellQuote(cliPath)} ]; then
  set -- node ${shellQuote(cliPath)}
else
  echo "pullpilot: not installed, skipping review (commit not blocked)" >&2
  exit 0
fi
# Blocks on the main findings list only; "Worth a second look" findings never block a commit.
"$@" review --staged --fast --fail-open --fail-on ${failOn} --timeout-seconds ${seconds}
status=$?
if [ "$status" -eq ${EXIT_FINDINGS} ]; then
  echo "pullpilot: blocking findings (>= ${failOn}). Fix them, or commit anyway with: git commit --no-verify" >&2
  exit 1
fi
exit 0
`;
}

const shellQuote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;

/** Where git will look for hooks (honours core.hooksPath and linked worktrees) plus tool detection. */
function locate(root) {
  const hooksDir = path.resolve(root, git.git(['rev-parse', '--git-path', 'hooks'], root).trim());
  let hooksPath = '';
  try { hooksPath = git.git(['config', '--get', 'core.hooksPath'], root, [0, 1]).trim(); } catch { hooksPath = ''; }
  const has = name => fs.existsSync(path.join(root, name));
  let pkg = '';
  try { pkg = fs.readFileSync(path.join(root, 'package.json'), 'utf8'); } catch { /* none */ }
  const husky = /(^|[\\/])\.husky([\\/]|$)/.test(hooksPath) || has('.husky');
  const lefthook = ['lefthook.yml', 'lefthook.yaml', '.lefthook.yml', '.lefthook.yaml', 'lefthook.json'].some(has) || /"lefthook"/.test(pkg);
  return { hooksDir, hooksPath, file: path.join(hooksDir, 'pre-commit'), manager: husky ? 'husky' : lefthook ? 'lefthook' : null };
}

function readHook(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

const backups = file => {
  const dir = path.dirname(file), base = path.basename(file) + BACKUP_SUFFIX;
  try { return fs.readdirSync(dir).filter(name => name === base || name.startsWith(base + '.')).sort().map(name => path.join(dir, name)); } catch { return []; }
};

function instructions(manager, command) {
  if (manager === 'husky') return `Husky manages this repository's hooks, so Pull Pilot did not change them. Add this line to .husky/pre-commit:\n  ${command}`;
  return `Lefthook manages this repository's hooks, so Pull Pilot did not change them. Add this to lefthook.yml:\n  pre-commit:\n    commands:\n      pullpilot:\n        run: ${command}`;
}

/** Runs the command string the managers should call; a non-zero exit from it must come only from findings. */
const managerCommand = ({ failOn, seconds }) => `pullpilot review --staged --fast --fail-open --fail-on ${failOn} --timeout-seconds ${seconds}`;

function install({ root, env = process.env, failOn = 'high', seconds = 60, force = false, dryRun = false, cliPath }) {
  if (!SEVERITIES.includes(failOn)) throw new HookError(`--fail-on must be one of ${SEVERITIES.join(', ')}.`);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 600) throw new HookError('--timeout-seconds must be a whole number from 1 to 600.');
  if (isCI(env)) return { status: 'SKIPPED_CI', message: 'CI detected: hook install is a no-op here.' };
  const where = locate(root);
  if (where.manager) {
    return { status: 'MANAGER', manager: where.manager, message: instructions(where.manager, managerCommand({ failOn, seconds })) };
  }
  const existing = readHook(where.file);
  const ours = existing !== null && existing.includes(MARKER);
  if (existing !== null && !ours && !force) {
    return { status: 'CONFLICT', file: where.file, message: `${where.file} already exists and was not written by Pull Pilot. Use --force to replace it (a backup is kept), or add this line to it yourself:\n  ${managerCommand({ failOn, seconds })}` };
  }
  let backup = null;
  if (existing !== null && !ours) backup = where.file + BACKUP_SUFFIX + (fs.existsSync(where.file + BACKUP_SUFFIX) ? `.${Date.now()}` : '');
  if (!dryRun) {
    fs.mkdirSync(where.hooksDir, { recursive: true });
    if (backup) fs.copyFileSync(where.file, backup);
    fs.writeFileSync(where.file, script({ failOn, seconds, cliPath }), { mode: 0o755 });
    fs.chmodSync(where.file, 0o755);
  }
  return { status: dryRun ? 'DRY_RUN' : ours ? 'UPDATED' : 'INSTALLED', file: where.file, backup, failOn, seconds,
    message: `${dryRun ? 'Would install' : 'Installed'} pre-commit hook at ${where.file}${backup ? ` (previous hook kept at ${backup})` : ''}.` };
}

function uninstall({ root, env = process.env, dryRun = false }) {
  if (isCI(env)) return { status: 'SKIPPED_CI', message: 'CI detected: hook uninstall is a no-op here.' };
  const where = locate(root);
  const existing = readHook(where.file);
  if (existing === null) return { status: 'NOT_INSTALLED', message: 'No pre-commit hook is installed.' };
  if (!existing.includes(MARKER)) return { status: 'FOREIGN', file: where.file, message: `${where.file} was not written by Pull Pilot; left untouched.` };
  const saved = backups(where.file).at(-1) || null;
  if (!dryRun) {
    if (saved) fs.renameSync(saved, where.file); else fs.rmSync(where.file);
  }
  return { status: dryRun ? 'DRY_RUN' : 'REMOVED', file: where.file, restored: saved,
    message: `${dryRun ? 'Would remove' : 'Removed'} the Pull Pilot hook${saved ? ` and ${dryRun ? 'restore' : 'restored'} ${saved}` : ''}.` };
}

function status({ root, env = process.env }) {
  const where = locate(root);
  const existing = readHook(where.file);
  const state = where.manager ? 'MANAGER' : existing === null ? 'NOT_INSTALLED' : existing.includes(MARKER) ? 'INSTALLED' : 'FOREIGN';
  const text = { INSTALLED: `Installed at ${where.file}.`, NOT_INSTALLED: `Not installed (hooks directory: ${where.hooksDir}).`,
    FOREIGN: `${where.file} exists but was not written by Pull Pilot.`, MANAGER: `${where.manager} manages hooks here; Pull Pilot is not installed by it. Run hook install for instructions.` }[state];
  return { status: state, file: where.file, manager: where.manager, ci: isCI(env), message: text + (isCI(env) ? ' (CI detected: install/uninstall are no-ops.)' : '') };
}

module.exports = { MARKER, SEVERITIES, EXIT_FINDINGS, HookError, isCI, script, locate, install, uninstall, status };
