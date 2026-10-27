'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const git = require('./git.cjs');
const { readSource } = require('./scan.cjs');

/** A fixed commit/range target or a checked, read-only working-tree view. */
function createLocalInvestigation({ backend, root, collected, aiprConfig, signal }) {
  if (aiprConfig.context?.enabled === false) throw new Error('Repository context is disabled in .aipr.yml. Enable context before investigating additional source.');
  const target = collected.mode === 'commit' ? collected.commit : collected.mode === 'range' ? collected.to : null;
  const snapshot = target || `workspace:${createHash('sha256').update(collected.diff).digest('hex')}`;
  let tree;
  const byPath = new Map();
  const stamp = stat => `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
  const verify = async () => {
    signal?.throwIfAborted();
    if (!target && git.workspaceDiff(root).diff !== collected.diff) throw new Error('Working tree changed during investigation. Run the review again.');
  };
  async function inventory() {
    if (tree) return tree;
    await verify();
    if (target) {
      const entries = git.git(['ls-tree', '-r', '-l', '-z', target], root).split('\0').filter(Boolean);
      tree = { truncated: entries.length > 10000, files: entries.slice(0, 10000).flatMap(entry => {
        const match = /^(\d+) blob ([a-f0-9]+)\s+(\d+)\t([\s\S]+)$/.exec(entry);
        if (!match) return [];
        const file = { path: match[4], mode: match[1], blobSha: match[2], size: Number(match[3]) };
        byPath.set(file.path, file); return [file];
      }) };
    } else {
      const entries = [...new Set(git.git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean))];
      tree = { truncated: entries.length > 10000, files: entries.slice(0, 10000).flatMap(relative => {
        if (path.isAbsolute(relative) || /[\\\x00-\x1f]/.test(relative) || relative.split('/').some(part => part === '..' || part === '.')) return [];
        try {
          const stat = fs.lstatSync(path.join(root, relative));
          const file = { path: relative, mode: stat.isFile() ? '100644' : '120000', size: stat.size, blobSha: stamp(stat) };
          byPath.set(relative, file); return [file];
        } catch { return []; }
      }) };
    }
    return tree;
  }
  const { createRepositoryInvestigationTools } = backend('services/review-investigation-tools.js');
  const { DiffFilterService } = backend('services/diff-filter.service.js');
  const execute = createRepositoryInvestigationTools({ snapshot, ignore: aiprConfig.ignore, beforeRead: verify,
    preferredPaths: DiffFilterService.splitDiffByFile(collected.diff).map(chunk => chunk.filename),
    getTree: inventory,
    getFileContent: async relative => {
      const file = byPath.get(relative);
      if (!file || file.size > 65536) return null;
      if (target) return git.git(['cat-file', 'blob', file.blobSha], root);
      if (stamp(fs.lstatSync(path.join(root, relative))) !== file.blobSha) throw new Error('Source changed');
      const result = readSource(root, relative, { maxFileBytes: 65536 });
      if (result.reason) return null;
      return result.source.replace(/^\d+ \| /gm, '');
    } });
  return { verify, forGroup() {
    // Local receipts stay in memory. No source, model transcript or API key is written to disk.
    const receipts = new Map();
    return { execute, beforeTurn: verify,
      checkpoint: async (step, run) => {
        if (receipts.has(step)) return receipts.get(step);
        const value = await run(); receipts.set(step, value); return value;
      } };
  } };
}
module.exports = { createLocalInvestigation };
