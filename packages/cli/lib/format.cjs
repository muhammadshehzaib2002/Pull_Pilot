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
    if (file.status === 'SKIPPED' && file.reason !== 'IGNORE_RULE') lines.push(`  Skipped: ${file.path} — ${file.reason}`);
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

module.exports = { describeTarget, oneLine, formatText, formatJson, formatMarkdown };
