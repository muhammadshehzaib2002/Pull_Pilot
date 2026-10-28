'use strict';

const picomatch = require('picomatch');
const git = require('./git.cjs');
const scan = require('./scan.cjs');

/** Recent non-merge commits with their changed paths; an empty or unborn repository has none. */
function readHistory(root, max) {
  let out;
  try { out = git.git(['log', `-n${max}`, '--no-merges', '--no-color', '--format=%x1e%H%x1f%s%x1f%b%x1f', '--name-only'], root); }
  catch { return []; }
  return out.split('\x1e').filter(record => record.trim()).map(record => {
    const [sha, subject = '', body = '', files = ''] = record.split('\x1f');
    return { sha: sha.trim(), subject: subject.trim(), body: body.trim(), files: files.split('\n').map(line => line.trim()).filter(Boolean) };
  });
}

/** Learns conventions from the working tree and local history; off when disabled. Never edits or uploads anything. */
function discover({ backend, root, aiprConfig, env = process.env }) {
  const api = backend('services/rule-discovery/index.js');
  if (!api.ruleDiscoveryEnabled(aiprConfig, 'local', env)) return null;
  const limits = api.LOCAL_DISCOVERY_LIMITS;
  const ignored = picomatch(aiprConfig.ignore, { dot: true });
  const paths = git.git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean)
    .filter(file => !file.split('/').some(part => scan.GENERATED.has(part) || scan.sensitive(part)) && !ignored(file));
  const selected = api.selectDiscoveryPaths(paths, limits);
  let incomplete = selected.incomplete;
  const files = [];
  for (const relative of [...selected.instructions, ...selected.sources]) {
    const read = scan.readSource(root, relative, { ...scan.LIMITS, maxFileBytes: limits.maxFileBytes });
    if (read.reason) { if (read.reason !== 'EMPTY_FILE') incomplete = true; continue; }
    files.push({ path: relative, content: read.content });
  }
  return api.discoverRules({ files, commits: readHistory(root, limits.maxCommits), incomplete });
}

/** The prompt block for these paths, or '' when discovery is off or nothing applies. */
function conventionsFor(backend, discovery, paths) {
  if (!discovery?.rules.length) return '';
  return backend('services/rule-discovery/index.js').formatConventions(discovery.rules, paths);
}

function formatText(discovery) {
  if (!discovery) return 'Convention discovery is off (discovered_rules: false in .aipr.yml, or PULLPILOT_RULE_DISCOVERY=off).\n';
  const { receipt, rules } = discovery;
  const label = { INSTRUCTIONS: 'project docs', CODE_PATTERN: 'code pattern', FIX_HISTORY: 'past fixes' };
  return [`Learned ${rules.length} project convention(s)${receipt.incomplete ? ' (partial: a read limit was reached)' : ''}.`,
    `Docs read: ${receipt.instructions.files.join(', ') || '(none found)'}`,
    `Source files scanned: ${receipt.patterns.filesScanned}. Commits read: ${receipt.history.commits} (${receipt.history.fixCommits} fixes).`, '',
    ...rules.map(rule => `- [${label[rule.source]}, ${rule.confidence.toLowerCase()}] ${rule.guideline}\n    evidence: ${rule.evidence}${rule.include ? `\n    applies to: ${rule.include.join(', ')}` : ''}`),
  ].join('\n') + '\n';
}

module.exports = { readHistory, discover, conventionsFor, formatText };
