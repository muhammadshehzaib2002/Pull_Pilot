'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const SCHEMA_VERSION = 1;
const LOCK_STALE_MS = 30_000, LOCK_WAIT_MS = 15_000;
/** Skip reasons that mean "not picked this run", so a later paged run can still pick the file. */
const DEFERRED_REASONS = new Set(['FILE_LIMIT', 'TOTAL_BYTE_LIMIT']);
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

class LedgerError extends Error {}

/** PULLPILOT_LEDGER overrides the file; the default is <repo>/.pullpilot/ledger.json. */
function ledgerPath(root, env = process.env) {
  return env.PULLPILOT_LEDGER ? path.resolve(root, env.PULLPILOT_LEDGER) : path.join(root, '.pullpilot', 'ledger.json');
}

const empty = () => ({ schemaVersion: SCHEMA_VERSION, files: {}, groups: {} });

/** Reads the ledger without locking (writes are atomic renames, so a read is never torn). */
function load(root, env = process.env) {
  const file = ledgerPath(root, env);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return empty();
    throw new LedgerError(`Cannot read the coverage ledger ${file}: ${error.message}`);
  }
  let data;
  try { data = JSON.parse(text); } catch { throw new LedgerError(`The coverage ledger ${file} is not valid JSON. Fix or delete it; Pull Pilot will not overwrite it.`); }
  if (!data || typeof data !== 'object' || data.schemaVersion !== SCHEMA_VERSION || typeof data.files !== 'object' || typeof data.groups !== 'object') {
    throw new LedgerError(`The coverage ledger ${file} has an unknown format. Fix or delete it; Pull Pilot will not overwrite it.`);
  }
  return data;
}

function acquire(lockDir) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { fs.mkdirSync(lockDir); return; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try { if (Date.now() - fs.statSync(lockDir).mtimeMs > LOCK_STALE_MS) { fs.rmdirSync(lockDir); continue; } } catch { continue; }
      if (Date.now() > deadline) throw new LedgerError(`The coverage ledger is locked by another run (${lockDir}). Try again, or delete that folder if no run is active.`);
      sleep(25 + Math.floor(Math.random() * 50));
    }
  }
}

/** Creates the ledger folder and its self-ignoring .gitignore up front, so a later write cannot change what a diff sees mid-run. */
function ensureDir(root, env = process.env) {
  const dir = path.dirname(ledgerPath(root, env));
  fs.mkdirSync(dir, { recursive: true });
  if (!env.PULLPILOT_LEDGER) { try { fs.writeFileSync(path.join(dir, '.gitignore'), '*\n', { flag: 'wx' }); } catch { /* exists */ } }
}

/** Locked read-modify-write; the file is replaced by an atomic rename, so a crash never leaves half a ledger. */
function update(root, mutate, env = process.env) {
  const file = ledgerPath(root, env);
  // The default folder ignores itself, so the ledger never shows up in git status or in a scan.
  ensureDir(root, env);
  const lockDir = file + '.lock';
  acquire(lockDir);
  try {
    const data = load(root, env);
    const result = mutate(data);
    const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    const descriptor = fs.openSync(temp, 'wx');
    try { fs.writeSync(descriptor, JSON.stringify(data, null, 2) + '\n'); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    fs.renameSync(temp, file);
    return result;
  } finally { try { fs.rmdirSync(lockDir); } catch { /* already gone */ } }
}

const newRunId = () => 'r_' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '_' + randomBytes(3).toString('hex');

/** Remembers exactly which files and hashes a group handed to the agent; mark refuses anything else. */
function recordHandout(root, { groupId, files, scope, runId = newRunId(), delegate = false }, env = process.env) {
  const at = new Date().toISOString();
  return update(root, data => {
    // A delegate group's hashes are diff hashes, so they stay out of the per-file entries that scan --resume reads.
    data.groups[groupId] = { runId, scope, handedOutAt: at, status: 'pending', paths: files.map(f => f.path),
      shas: Object.fromEntries(files.map(f => [f.path, f.sha256])), ...(delegate ? { delegate: true } : {}) };
    for (const file of delegate ? [] : files) {
      const entry = data.files[file.path] ??= {};
      // A newer hash invalidates an older review; keep reviewedSha256 so the file reads as stale, not unseen.
      Object.assign(entry, { sha256: file.sha256, status: entry.status === 'reviewed' && entry.reviewedSha256 === file.sha256 ? 'reviewed' : 'pending',
        groupId, runId, at });
    }
    return { runId };
  }, env);
}

/** A resume plan changes as groups get marked, so the groups it offered are kept until they are marked. */
function recordPlan(root, groups, env = process.env) {
  return update(root, data => {
    data.planned ??= {};
    for (const id of Object.keys(data.planned)) if (data.groups[id] && data.groups[id].status !== 'pending') delete data.planned[id];
    const at = new Date().toISOString();
    for (const group of groups) data.planned[group.id] = { ...group, plannedAt: at };
  }, env);
}
const plannedGroup = (root, id, env = process.env) => load(root, env).planned?.[id] ?? null;

function findGroup(data, id) {
  if (data.groups[id]) return id;
  const matches = id.length >= 8 ? Object.keys(data.groups).filter(key => key.startsWith(id) || key.replace(/^g_/, '').startsWith(id)) : [];
  if (matches.length === 1) return matches[0];
  throw new LedgerError(matches.length > 1 ? `Group ID ${id} is ambiguous; use more characters.`
    : `Group ${id} was never handed out by scan --group on this ledger. Read it with pullpilot scan <path> --group <id> first; a group cannot be marked without being read.`);
}

/** Parses "3" (group total) or "a.js=2,b.js=0" (per file). */
function parseFindings(value) {
  if (value === undefined) return { total: null, perFile: {} };
  if (/^\d+$/.test(value)) return { total: Number(value), perFile: {} };
  const perFile = {};
  for (const part of String(value).split(',')) {
    const match = /^(.+)=(\d+)$/.exec(part);
    if (!match) throw new LedgerError('--findings takes a number or path=count pairs, for example a.js=2,b.js=0.');
    perFile[match[1]] = Number(match[2]);
  }
  return { total: Object.values(perFile).reduce((n, c) => n + c, 0), perFile };
}

/** status is 'reviewed', 'skipped' (reason needed) or 'failed' (reason needed). */
function markGroup(root, { id, status, reason, findings, runId }, env = process.env) {
  if (!['reviewed', 'skipped', 'failed'].includes(status)) throw new LedgerError('Mark a group as reviewed, skipped or failed.');
  if (status !== 'reviewed' && !String(reason ?? '').trim()) throw new LedgerError(`Marking a group ${status} needs a reason.`);
  const counts = parseFindings(findings);
  const at = new Date().toISOString();
  return update(root, data => {
    const groupId = findGroup(data, id);
    const group = data.groups[groupId];
    for (const key of Object.keys(counts.perFile)) if (!group.paths.includes(key)) throw new LedgerError(`${key} is not in group ${groupId}.`);
    const files = [];
    for (const relative of group.paths) {
      files.push(relative);
      if (group.delegate) continue;
      const entry = data.files[relative] ??= {};
      // The hash is the one the agent was handed, not whatever the file holds now.
      const sha = group.shas[relative];
      Object.assign(entry, { sha256: sha, status, groupId, runId: runId ?? group.runId, at,
        findings: counts.perFile[relative] ?? (group.paths.length === 1 ? counts.total : null) });
      if (status === 'reviewed') { entry.reviewedSha256 = sha; delete entry.reason; } else entry.reason = String(reason).trim();
    }
    Object.assign(group, { status, markedAt: at, findings: counts.total, ...(status === 'reviewed' ? {} : { reason: String(reason).trim() }) });
    return { groupId, status, files, findings: counts.total };
  }, env);
}

// Relative JS/TS imports only: a cheap, honest one-hop graph, not a resolver for every language.
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]*|\.{1,2})['"]/g;
const EXTENSIONS = ['', '.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '/index.js', '/index.ts', '/index.tsx', '/index.cjs', '/index.mjs'];
function importSpecifiers(file, content) {
  return /\.(?:[cm]?[jt]sx?)$/.test(file) ? [...content.matchAll(IMPORT_RE)].map(match => match[1]) : [];
}
function resolveImports(file, specifiers, known) {
  const found = new Set();
  for (const specifier of specifiers) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
    for (const extension of EXTENSIONS) if (known.has(base + extension)) { found.add(base + extension); break; }
  }
  return found;
}

module.exports = { ensureDir, SCHEMA_VERSION, DEFERRED_REASONS, LedgerError, ledgerPath, load, update, recordHandout, recordPlan, plannedGroup, markGroup, newRunId, importSpecifiers, resolveImports, parseFindings, compare };
