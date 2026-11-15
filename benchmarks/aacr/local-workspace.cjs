'use strict';
// Builds the same two-commit workspace as plain-codex.cjs (base tree, then PR head tree) from the local prepared
// AACR store instead of fetching from GitHub. The store is a partial clone without blobs over 64 KB:
// changed files over that size are downloaded individually from GitHub; unchanged ones are left out and counted.
const fs = require('node:fs'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { exactSha, safeRepo } = require('../pr-scale/common.cjs');

const env = () => ({ ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' });
const git = (cwd, args, extra = {}) => execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=', '-c', 'core.longpaths=true', ...args],
  { cwd, env: env(), maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'], ...extra });

/** `git ls-tree -r -z`: [{ mode, type, sha, path }] */
function tree(repo, sha) {
  return git(repo, ['ls-tree', '-r', '-z', '--full-tree', sha]).toString('utf8').split('\0').filter(Boolean).map(line => {
    const [meta, file] = [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)];
    const [mode, type, objectSha] = meta.split(' ');
    return { mode, type, sha: objectSha, path: file };
  });
}

/** Streams `git cat-file --batch`; calls onBlob(sha, Buffer|null) for each requested sha (null when not in the store). */
function readBlobs(repo, shas, onBlob) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', repo, 'cat-file', '--batch'], { env: env(), windowsHide: true });
    let pending = Buffer.alloc(0), want = null, err = '';
    child.stdout.on('data', chunk => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      for (;;) {
        if (!want) {
          const nl = pending.indexOf(10); if (nl < 0) return;
          const header = pending.subarray(0, nl).toString('utf8').split(' '); pending = pending.subarray(nl + 1);
          if (header[1] === 'missing') { onBlob(header[0], null); continue; }
          want = { sha: header[0], size: Number(header[2]) };
        }
        if (pending.length < want.size + 1) return;
        onBlob(want.sha, Buffer.from(pending.subarray(0, want.size))); pending = pending.subarray(want.size + 1); want = null;
      }
    });
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => code ? reject(Error(`git cat-file failed: ${err.slice(0, 300)}`)) : resolve());
    child.stdin.end([...new Set(shas)].join('\n') + '\n');
  });
}

async function rawFile(repository, sha, file) {
  const url = `https://raw.githubusercontent.com/${repository}/${sha}/${file.split('/').map(encodeURIComponent).join('/')}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw Error(`Large changed file not downloadable (${res.status}): ${file}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Writes the blobs of `entries` into `work`; returns the paths whose blobs the store does not hold. */
async function writeEntries(repo, work, entries) {
  const bySha = new Map(), missing = [];
  for (const e of entries) if (e.type === 'blob') (bySha.get(e.sha) ?? bySha.set(e.sha, []).get(e.sha)).push(e.path);
  await readBlobs(repo, [...bySha.keys()], (sha, data) => {
    for (const file of bySha.get(sha) ?? []) {
      if (!data) { missing.push(file); continue; }
      const target = path.join(work, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, data);
    }
  });
  return missing;
}

async function buildLocalWorkspace(storeDir, workRoot, item) {
  if (!safeRepo(item.repository) || !exactSha(item.baseSha) || !exactSha(item.headSha)) throw Error('Invalid case identity');
  const repo = path.join(storeDir, 'repos', item.repository.replace('/', '__') + '.git');
  for (const sha of [item.baseSha, item.headSha]) git(repo, ['cat-file', '-e', sha + '^{commit}']);
  const work = path.join(workRoot, item.instanceId.replace(/[^\w.@-]/g, '_'));
  fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
  const id = ['-c', 'user.name=benchmark', '-c', 'user.email=benchmark@example.invalid', '-c', 'commit.gpgsign=false'];
  git(work, ['init', '--quiet']);

  const raw = git(repo, ['diff', '--no-renames', '--name-status', '-z', item.baseSha, item.headSha]).toString('utf8').split('\0').filter(Boolean);
  const changes = []; for (let i = 0; i < raw.length; i += 2) changes.push({ status: raw[i], file: raw[i + 1] });
  const changedFiles = new Set(changes.map(c => c.file));
  const download = async (sha, file) => {
    const target = path.join(work, file); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, await rawFile(item.repository, sha, file));
  };

  // Base tree: every blob the store holds. Unchanged files over 64 KB are absent from both commits, so the PR diff is
  // unaffected; a changed file's large base version is downloaded so the diff stays a modification.
  const baseMissing = await writeEntries(repo, work, tree(repo, item.baseSha));
  const baseDownloads = baseMissing.filter(f => changedFiles.has(f));
  for (const file of baseDownloads) await download(item.baseSha, file);
  git(work, ['add', '-A', '-f']); git(work, [...id, 'commit', '--quiet', '--allow-empty', '-m', 'base']);

  // Head: apply only the PR's own changes; large changed files are downloaded.
  const head = new Map(tree(repo, item.headSha).map(e => [e.path, e])), changed = [];
  for (const { status, file } of changes) {
    fs.rmSync(path.join(work, file), { force: true, recursive: true });
    if (status !== 'D' && head.get(file)?.type === 'blob') changed.push(head.get(file));
  }
  const headDownloads = await writeEntries(repo, work, changed);
  for (const file of headDownloads) await download(item.headSha, file);
  git(work, ['add', '-A', '-f']); git(work, [...id, 'commit', '--quiet', '--allow-empty', '-m', 'change']);
  const changedMissing = [...baseDownloads, ...headDownloads];
  return { work, omittedUnchangedLargeFiles: baseMissing.length - baseDownloads.length, downloadedChangedFiles: changedMissing.length };
}

module.exports = { buildLocalWorkspace, readBlobs, tree };
