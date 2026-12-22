'use strict';

const ledger = require('./ledger.cjs');
const { skipLabel, oneLine } = require('./format.cjs');

const TEXT_LIST_LIMIT = 40;

/**
 * Hooks for scan.collect: files already reviewed at the same hash take no slot, so every run
 * pages on to the next files. changedOnly also re-queues files that import a changed file.
 */
function createResume({ root, env = process.env, changedOnly = false, readSource }) {
  const data = ledger.load(root, env);
  const unchangedFiles = new Map();
  const requeued = [];
  const entryFor = relative => data.files[relative];
  return {
    mode: changedOnly ? 'changed-only' : 'resume',
    requeued,
    skipFile(relative, file) {
      const entry = entryFor(relative);
      if (!entry) return false;
      const reviewed = entry.status === 'reviewed' && entry.reviewedSha256 === file.sha256;
      const skipped = entry.status === 'skipped' && entry.sha256 === file.sha256;
      if (!reviewed && !skipped) return false;
      if (reviewed) unchangedFiles.set(relative, { file, specifiers: changedOnly ? ledger.importSpecifiers(relative, file.content) : [] });
      return true;
    },
    unchanged(relative, file) {
      const entry = entryFor(relative);
      return entry.status === 'reviewed'
        ? { path: relative, status: 'UNCHANGED', sha256: file.sha256, bytes: file.bytes, lineCount: file.lineCount, groupId: undefined }
        : { path: relative, status: 'SKIPPED', reason: 'PREVIOUSLY_SKIPPED', detail: entry.reason };
    },
    /** Adds unchanged importers of changed files back into the selection (one hop, relative JS/TS imports). */
    finish({ files, selected, totalBytes, limits, root: scanRoot }) {
      if (!changedOnly) return totalBytes;
      const changed = new Set([...selected.keys()].filter(relative => entryFor(relative)?.reviewedSha256));
      if (!changed.size) return totalBytes;
      const known = new Set(files.map(file => file.path));
      for (const [relative, { specifiers }] of unchangedFiles) {
        const imports = ledger.resolveImports(relative, specifiers, known);
        const via = [...imports].find(target => changed.has(target));
        if (!via) continue;
        const index = files.findIndex(file => file.path === relative);
        const fresh = readSource(scanRoot, relative, limits);
        let reason = fresh.reason;
        if (!reason && selected.size >= limits.maxFiles) reason = 'FILE_LIMIT';
        if (!reason && totalBytes + fresh.bytes > limits.maxTotalBytes) reason = 'TOTAL_BYTE_LIMIT';
        if (reason) { files[index] = { path: relative, status: 'SKIPPED', reason }; continue; }
        totalBytes += fresh.bytes;
        selected.set(relative, fresh);
        files[index] = { path: relative, status: 'PENDING', sha256: fresh.sha256, bytes: fresh.bytes, lineCount: fresh.lineCount, requeuedBecause: via };
        requeued.push({ path: relative, changedImport: via });
      }
      return totalBytes;
    },
  };
}

/** Serves a group an earlier resume plan offered, if every file still has the planned content. */
function plannedResult({ root, env, id, result, readSource }) {
  const stored = ledger.plannedGroup(root, id, env);
  if (!stored) return null;
  const selected = new Map();
  for (const relative of stored.paths) {
    const file = readSource(root, relative);
    if (file.reason || file.sha256 !== stored.shas?.[relative]) throw new ledger.LedgerError(`Group ${id.slice(0, 14)}… changed since it was planned (${relative}). Run pullpilot scan --resume again for current groups.`);
    selected.set(relative, file);
  }
  const { shas, plannedAt, scope, ...group } = stored;
  return { ...result, manifest: { ...result.manifest, scope: scope ?? result.manifest.scope, groups: [group] }, selected };
}

/** Notice for files a run did not select because of the per-run limits; null when nothing was left out. */
function pagingNotice(files, limits) {
  const deferred = files.filter(file => file.status === 'SKIPPED' && ledger.DEFERRED_REASONS.has(file.reason));
  if (!deferred.length) return null;
  const byFiles = deferred.filter(file => file.reason === 'FILE_LIMIT').length;
  return { notSelected: deferred.length, maxFiles: limits.maxFiles, maxTotalBytes: limits.maxTotalBytes,
    message: `${deferred.length} file${deferred.length === 1 ? ' was' : 's were'} NOT selected in this run (${byFiles} over the ${limits.maxFiles}-file limit, ${deferred.length - byFiles} over the total size limit). `
      + 'They are not reviewed. Review this page, mark each group with pullpilot ledger mark, then run pullpilot scan --resume for the next page.' };
}

/** Honest coverage from the current tree and the ledger. Nothing here comes from a model's claim. */
function status({ collected, root, env = process.env }) {
  const data = ledger.load(root, env);
  const reviewed = [], stale = [], neverReviewed = [], handedOut = [], failed = [], agentSkipped = [], excluded = [];
  for (const file of collected.files) {
    if (file.status === 'SKIPPED') { excluded.push({ path: file.path, reason: file.reason }); continue; }
    const entry = data.files[file.path];
    if (entry?.status === 'reviewed' && entry.reviewedSha256 === file.sha256) reviewed.push(file.path);
    else if (entry?.status === 'skipped' && entry.sha256 === file.sha256) agentSkipped.push({ path: file.path, reason: entry.reason });
    else if (entry?.status === 'failed' && entry.sha256 === file.sha256) failed.push({ path: file.path, reason: entry.reason });
    else if (entry?.reviewedSha256) stale.push(file.path);
    else if (entry?.status === 'pending' && entry.sha256 === file.sha256) handedOut.push(file.path);
    else neverReviewed.push(file.path);
  }
  const total = collected.files.length - excluded.length;
  const inScope = new Set(collected.files.map(file => file.path));
  const scopePrefix = collected.scope === '.' ? '' : collected.scope + '/';
  const removed = Object.keys(data.files).filter(relative => (!scopePrefix || relative.startsWith(scopePrefix) || relative === collected.scope) && !inScope.has(relative)).length;
  const fullCoverage = total > 0 && reviewed.length === total;
  return { schemaVersion: 1, scope: collected.scope, ledger: ledger.ledgerPath(root, env), fullCoverage, total, reviewed: reviewed.length,
    stale, neverReviewed, handedOutNotMarked: handedOut, failed, skipped: agentSkipped, excluded, removedFromTree: removed,
    summary: fullCoverage
      ? `Full coverage: all ${total} reviewable files were reviewed at their current content.`
      : `PARTIAL coverage: ${reviewed.length} of ${total} reviewable files fully reviewed at their current content. Do not report this scope as fully reviewed.` };
}

function formatStatus(result) {
  const list = (title, items, render) => items.length ? [`${title} (${items.length}):`, ...items.slice(0, TEXT_LIST_LIMIT).map(item => '  - ' + render(item)),
    ...(items.length > TEXT_LIST_LIMIT ? [`  ... and ${items.length - TEXT_LIST_LIMIT} more (use --json for the full list)`] : []), ''] : [];
  return [`Pull Pilot coverage ledger · ${result.scope}`, `Ledger: ${result.ledger}`, '', result.summary, '',
    ...list('Never reviewed', result.neverReviewed, String),
    ...list('Stale (changed since they were reviewed)', result.stale, String),
    ...list('Handed to an agent but not marked', result.handedOutNotMarked, String),
    ...list('Failed', result.failed, f => `${f.path} — ${oneLine(f.reason)}`),
    ...list('Skipped by the reviewer', result.skipped, f => `${f.path} — ${oneLine(f.reason)}`),
    ...list('Excluded by policy, never read', result.excluded, f => `${f.path} — ${skipLabel(f.reason)}`),
    ...(result.removedFromTree ? [`${result.removedFromTree} ledger entr${result.removedFromTree === 1 ? 'y is' : 'ies are'} for files no longer in the tree (ignored).`, ''] : []),
  ].join('\n');
}

module.exports = { createResume, plannedResult, pagingNotice, status, formatStatus };
