'use strict';

function describeTarget(collected) {
  if (collected.mode === 'commit') return `commit ${collected.commit.slice(0, 7)}`;
  if (collected.mode === 'range') return `${collected.mergeBase.slice(0, 7)}..${collected.to.slice(0, 7)}`;
  return 'uncommitted changes';
}

/** Collapses model text to one line so a finding cannot fake extra output lines. */
function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim();
}

const SKIP_LABELS = {
  IGNORE_RULE: 'on the ignore list (built-in or your .aipr.yml)', SENSITIVE_FILE: 'may hold passwords or keys, so it is never sent',
  GENERATED_OR_DEPENDENCY: 'generated or third-party code', SYMLINK: 'a symlink', BINARY_DIFF: 'a binary file',
  BINARY_OR_NON_UTF8: 'a binary or non-UTF-8 file', NO_TEXT_CHANGES: 'no text lines changed (only mode or name)',
  GROUP_BYTE_LIMIT: 'too big to fit in one group', FILE_TOO_LARGE: 'the file is too large',
  FILE_LIMIT: 'over the file-count limit', TOTAL_BYTE_LIMIT: 'over the total size limit', GROUP_LIMIT: 'too many groups for one review',
  EMPTY_FILE: 'the file is empty', MISSING_FILE: 'the file no longer exists', UNREADABLE_FILE: 'the file could not be read',
  NOT_REGULAR_FILE: 'not a regular file', OUTSIDE_PROJECT: 'outside the project', UNSAFE_PATH: 'an unsafe file path',
};
/** Plain words for a skip code; unknown codes are shown as-is. */
const skipLabel = code => SKIP_LABELS[code] ?? oneLine(code);

/** Plain paths stay bare; anything with spaces or control characters is quoted. */
const show = p => /^[\w./@+-]+$/.test(p) ? p : JSON.stringify(p);
const isTest = p => /(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\.[^./]+$/.test(p);

/** One sentence on why a group's files sit together, from the planner's own links. */
function whyGrouped(links, paths) {
  if (paths.length === 1) return 'One file on its own.';
  // Full paths are listed under the reason, so name files briefly unless two share a name.
  const base = p => p.slice(p.lastIndexOf('/') + 1);
  const name = p => show(paths.filter(other => base(other) === base(p)).length > 1 ? p : base(p));
  const linked = new Set(), parts = [];
  for (const [from, to] of links.imports) { parts.push(`${name(from)} uses ${name(to)}`); linked.add(from).add(to); }
  for (const [a, b] of links.tests) {
    const [code, test] = isTest(a) && !isTest(b) ? [b, a] : [a, b];
    parts.push(isTest(test) && !isTest(code) ? `${name(code)} with its test ${name(test)}` : `${name(a)} and ${name(b)} share a name`);
    linked.add(a).add(b);
  }
  for (const [from, to] of links.moves) { parts.push(`${show(from)} moved to ${show(to)}`); linked.add(from).add(to); }
  const unique = [...new Set(parts)];
  const shown = unique.slice(0, 2).join('; ') + (unique.length > 2 ? `; and ${unique.length - 2} more links` : '');
  const rest = paths.filter(p => !linked.has(p)).length;
  if (links.folder) return unique.length ? `All in ${show(links.folder + '/')}: ${shown}.` : `All in ${show(links.folder + '/')}.`;
  if (!unique.length) return 'Not linked to each other. They share spare room so you get fewer groups.';
  return `${shown}${rest ? `. The other ${rest === 1 ? 'file shares' : `${rest} files share`} spare room` : ''}.`;
}

const tokens = n => n >= 1000 ? `~${(n / 1000).toFixed(1).replace(/\.0$/, '')}k tokens` : `~${n} tokens`;
const count = n => `${n} file${n === 1 ? '' : 's'}`;

/** Readable plan body shared by delegate review and scan: summary, numbered groups, plain skip reasons. */
function planLines(payload) {
  const skipped = payload.files.filter(f => f.status === 'SKIPPED');
  return [`${count(payload.coverage.pending)} to review in ${payload.groups.length} group${payload.groups.length === 1 ? '' : 's'} (${tokens(payload.estimatedSourceTokens)}), ${payload.coverage.skipped} skipped.`,
    'Token counts are rough (source size / 4) and leave out rules and context.', '', ...payload.groups.flatMap((g, i) => [
      `Group ${i + 1} · ${count(g.paths.length)} · ${tokens(g.estimatedSourceTokens)}`,
      `  Why: ${g.reason}`, ...g.paths.map(p => `  - ${show(p)}`), '',
    ]), ...(skipped.length ? [`Skipped ${count(skipped.length)}:`, ...skipped.map(f => `  - ${show(f.path)} — ${skipLabel(f.reason)}`), ''] : [])];
}

function formatText({ collected, result, provider, model, rulesFile }) {
  const lines = [];
  const reviewed = result.coverage ? result.coverage.files.filter(f => f.status === 'REVIEWED').length : 0;
  lines.push(`Pull Pilot review · ${describeTarget(collected)} · ${provider} (${model}) · rules: ${rulesFile || 'defaults'}`);
  if (!result.includedFiles.length) {
    lines.push(result.ignoredFiles.length
      ? `Nothing to review: all ${result.ignoredFiles.length} changed file(s) are ignored by the rules file.`
      : 'Nothing to review: no changes found.');
    return lines.join('\n') + '\n';
  }
  lines.push('');
  if (!result.findings.length) lines.push(result.failures.length || result.coverage?.status === 'PARTIAL'
    ? 'No confirmed findings; review is incomplete.' : 'No findings.');
  for (const finding of result.findings) {
    lines.push(`[${finding.priority}] ${finding.filePath}:${finding.lineNumber} · ${finding.agentType}${finding.corroborated ? ' · corroborated' : ''}`);
    lines.push(`  ${oneLine(finding.issue)}`);
    if (finding.suggestion) lines.push(`  Suggestion: ${oneLine(finding.suggestion)}`);
    lines.push('');
  }
  if (result.possible?.length) {
    lines.push('Worth a look (suspected, but the code could not confirm or rule it out):');
    for (const finding of result.possible) {
      lines.push(`  [${finding.priority}?] ${finding.filePath}:${finding.lineNumber} · ${finding.agentType} — ${oneLine(finding.issue)}`);
      if (finding.uncertainty) lines.push(`    Why unconfirmed: ${oneLine(finding.uncertainty)}`);
    }
    lines.push('');
  }
  if (result.risk) lines.push(`Risk: ${result.risk.verdict} (score ${result.risk.score})`);
  const failed = result.coverage ? result.coverage.files.filter(f => f.status === 'FAILED').length : 0;
  const skipped = result.coverage ? result.coverage.files.filter(f => f.status === 'SKIPPED' && f.reason !== 'IGNORE_RULE').length : 0;
  lines.push(`Coverage: ${reviewed} reviewed, ${result.ignoredFiles.length} ignored by rules, ${skipped} skipped, ${failed} failed.`);
  for (const report of result.coverage?.investigations ?? []) lines.push(`Investigation: ${report.status} · ${report.requests} model requests, ${report.toolCalls} tool requests${report.reasons.length ? ' · ' + report.reasons.join(', ') : ''}. Background files are not counted as reviewed.`);
  for (const report of result.coverage?.findingVerifications ?? []) lines.push(`Finding check: ${report.status} · ${report.confirmed} confirmed, ${report.rejected} rejected, ${report.unverifiable} unverifiable by a second model pass.`);
  for (const report of result.coverage?.additionalReviews ?? []) lines.push(`Additional search: ${report.status} · ${report.addedCandidates} extra candidates before verification. This is not exhaustive coverage.`);
  for (const failure of result.failures) lines.push(`  Failed: ${failure.paths.join(', ')} — ${oneLine(failure.message)}`);
  for (const file of result.coverage?.files ?? []) {
    if (file.status === 'SKIPPED' && file.reason !== 'IGNORE_RULE') lines.push(`  Skipped: ${file.path} — ${skipLabel(file.reason)}`);
  }
  return lines.join('\n') + '\n';
}

function formatJson({ collected, result, provider, model, rulesFile }) {
  const { diff, ...target } = collected;
  return JSON.stringify({ schemaVersion: 1, target, provider, model, rulesFile, ...result }, null, 2) + '\n';
}

function formatMarkdown(payload) {
  const { cell, code } = require('./reports.cjs');
  const { collected, result, provider, model } = payload;
  return ['# Pull Pilot review', '', `${cell(describeTarget(collected))} · ${cell(provider)} (${cell(model)})`, '',
    '## Findings', '', ...(result.findings.length ? result.findings.flatMap(f => [
      `- **${cell(f.priority)}** ${code(f.filePath + ':' + f.lineNumber)} — ${cell(f.agentType)}: ${cell(f.issue)}`,
      ...(f.suggestion ? [`  Suggestion: ${cell(f.suggestion)}`] : []),
    ]) : [result.failures.length || result.coverage?.status === 'PARTIAL' ? 'No confirmed findings; review is incomplete.' : 'No confirmed findings.']), '',
    '## Worth a look', '', ...(result.possible?.length ? result.possible.map(f => `- ${code(f.filePath + ':' + f.lineNumber)}: ${cell(f.issue)} — missing evidence: ${cell(f.uncertainty || 'not established')}`) : ['None.']), '',
    '## Coverage', '', '| File | Status | Reason |', '| --- | --- | --- |',
    ...(result.coverage?.files ?? []).map(f => `| ${code(f.path)} | ${cell(f.status)} | ${cell(f.reason || '')} |`), '',
    ...result.failures.map(f => `- Failed ${f.paths.map(code).join(', ')}: ${cell(f.message)}`), '',
    ...formatText(payload).split('\n').filter(line => /^(Coverage:|Investigation:|Finding check:|Additional search:|Risk:)/.test(line)).map(cell), ''].join('\n');
}

module.exports = { describeTarget, oneLine, skipLabel, whyGrouped, planLines, formatText, formatJson, formatMarkdown };
