'use strict';
const path = require('node:path');
const picomatch = require('picomatch');
const git = require('./git.cjs');

const ACTIONS = { callers: 'callers', tests: 'tests', siblings: 'siblings', graph: 'changed' };

/** Function-level call graph facts as JSON. No model call; facts are cached by file content hash in the git directory. */
function run({ backend, root, aiprConfig, action, symbol, collected }) {
  const { queryCallGraph, readWorkspaceFiles } = backend('services/call-graph/query.js');
  const listed = git.git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean);
  const ignored = aiprConfig?.ignore?.length ? picomatch(aiprConfig.ignore, { dot: true }) : undefined;
  const gitPath = git.git(['rev-parse', '--git-path', 'pullpilot/call-graph-v1.json'], root).trim();
  return queryCallGraph({ files: readWorkspaceFiles(root, [...new Set(listed)], ignored), action: ACTIONS[action], symbol, diff: collected?.diff,
    cacheFile: path.resolve(root, gitPath) });
}

module.exports = { ACTIONS, run };
