'use strict';

const { spawnSync } = require('node:child_process');

/** Git's well-known empty tree, used as the base before a repository's first commit. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color'];
const MAX_BUFFER = 64 * 1024 * 1024;

class GitError extends Error {}

/** Runs git without a shell; `okStatuses` lists exit codes that are not failures. */
function git(args, cwd, okStatuses = [0]) {
  const result = spawnSync('git', ['--no-pager', ...args], { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (result.error) throw new GitError(`git could not run: ${result.error.message}`);
  if (!okStatuses.includes(result.status)) throw new GitError((result.stderr || `git ${args[0]} failed`).trim());
  return result.stdout;
}

function repoRoot(cwd) {
  try { return git(['rev-parse', '--show-toplevel'], cwd).trim(); }
  catch { throw new GitError('Not inside a git repository.'); }
}

/** Resolves a user-supplied ref to a commit SHA; refs that look like options are refused. */
function resolveCommit(root, ref) {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-')) throw new GitError(`Invalid git ref: ${ref}`);
  try { return git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], root).trim(); }
  catch { throw new GitError(`Unknown commit or branch: ${ref}`); }
}

function hasHead(root) {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: root }).status === 0;
}

/** Staged, unstaged and untracked changes against HEAD (or the empty tree before the first commit). */
function workspaceDiff(root) {
  const base = hasHead(root) ? 'HEAD' : EMPTY_TREE;
  let diff = git(['diff', ...DIFF_FLAGS, base], root);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean);
  for (const file of untracked) {
    // --no-index exits 1 when the files differ, which is always true against /dev/null.
    diff += git(['diff', ...DIFF_FLAGS, '--no-index', '--', '/dev/null', file], root, [0, 1]);
  }
  return { mode: 'workspace', base, diff };
}

/** Only what is in the index (`git diff --cached`): never unstaged edits or untracked files. */
function stagedDiff(root) {
  const base = hasHead(root) ? 'HEAD' : EMPTY_TREE;
  return { mode: 'staged', base, diff: git(['diff', '--cached', ...DIFF_FLAGS, base], root) };
}

function commitDiff(root, ref) {
  const commit = resolveCommit(root, ref);
  const diff = git(['show', ...DIFF_FLAGS, '--format=', '--diff-merges=first-parent', commit], root);
  return { mode: 'commit', commit, diff };
}

/** Changes on `to` since it branched from `from`, like a pull request. */
function rangeDiff(root, fromRef, toRef) {
  const from = resolveCommit(root, fromRef);
  const to = resolveCommit(root, toRef);
  let mergeBase;
  try { mergeBase = git(['merge-base', from, to], root).trim(); }
  catch { throw new GitError(`${fromRef} and ${toRef} share no history.`); }
  const diff = git(['diff', ...DIFF_FLAGS, mergeBase, to], root);
  return { mode: 'range', from, to, mergeBase, diff };
}

/** Picks the diff mode from parsed options: --commit, --from/--to, or the workspace. */
function collectDiff(root, options) {
  if (options.commit && (options.from || options.to)) throw new GitError('Use either --commit or --from/--to, not both.');
  if (options.staged && (options.commit || options.from || options.to)) throw new GitError('--staged cannot be combined with --commit or --from/--to.');
  if (options.staged) return stagedDiff(root);
  if (options.commit) return commitDiff(root, options.commit);
  if (options.from || options.to) {
    if (!options.from || !options.to) throw new GitError('--from and --to must be given together.');
    return rangeDiff(root, options.from, options.to);
  }
  return workspaceDiff(root);
}

const refExists = (root, ref) => spawnSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { cwd: root }).status === 0;

/** The main branch to compare against: origin's HEAD, else origin/main|master, else local main|master. */
function defaultBranch(root) {
  const remoteHead = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { cwd: root, encoding: 'utf8' });
  if (remoteHead.status === 0 && remoteHead.stdout.trim()) return remoteHead.stdout.trim();
  return ['origin/main', 'origin/master', 'main', 'master'].find(ref => refExists(root, ref)) ?? null;
}

/** Which branch the working tree holds, and how far it is from the main branch as of the last fetch. */
function branchInfo(root) {
  if (!hasHead(root)) return { current: null, head: null, detached: false, base: null, behind: null, ahead: null };
  const name = git(['rev-parse', '--abbrev-ref', 'HEAD'], root).trim();
  const detached = name === 'HEAD';
  const head = git(['rev-parse', 'HEAD'], root).trim();
  const base = defaultBranch(root);
  let behind = null, ahead = null;
  if (base) {
    try { [behind, ahead] = git(['rev-list', '--left-right', '--count', `${base}...HEAD`], root).trim().split(/\s+/).map(Number); }
    catch { behind = ahead = null; }
  }
  return { current: detached ? null : name, head, detached, base, behind, ahead };
}

/** One line naming the scanned branch, with a warning when it trails the main branch. */
function describeBranch(info) {
  if (!info?.head) return 'Branch: none yet (no commits). Scanning the files in this folder.';
  const where = info.detached ? `detached at ${info.head.slice(0, 7)}` : `${info.current} (${info.head.slice(0, 7)})`;
  if (!info.base) return `Branch: ${where}. No main branch found to compare against.`;
  if (!info.behind) return `Branch: ${where}. Up to date with ${info.base} as of the last fetch.`;
  return `Branch: ${where}. WARNING: ${info.behind} commit${info.behind === 1 ? '' : 's'} behind ${info.base} as of the last fetch. `
    + 'Check this is the branch you meant to audit.';
}

module.exports = { EMPTY_TREE, GitError, git, repoRoot, resolveCommit, workspaceDiff, stagedDiff, commitDiff, rangeDiff, collectDiff, defaultBranch, branchInfo, describeBranch };
