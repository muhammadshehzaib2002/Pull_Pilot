'use strict';

function describeTarget(collected) {
  if (collected.mode === 'commit') return `commit ${collected.commit.slice(0, 7)}`;
  if (collected.mode === 'range') return `${collected.mergeBase.slice(0, 7)}..${collected.to.slice(0, 7)}`;
  if (collected.mode === 'staged') return 'staged changes';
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

const SCANNERS = { SAST: 'the SAST scanner', SECRETS: 'the secrets scanner', DEPENDENCIES: 'the dependency scanner', RULES: 'a repository rule', 'rule-check': 'a project rule check', LINTER: 'a linter' };
const LINTER_REASONS = {
  DISABLED_BY_CONFIG: 'disabled in .aipr.yml', NOT_INSTALLED: 'not installed', HOSTED_ONLY: 'hosted review only',
  TIME_BUDGET: 'time budget used up', TIMEOUT: 'timed out', OUTPUT_LIMIT: 'output limit exceeded', EXIT_CODE: 'crashed',
  UNPARSABLE_OUTPUT: 'unusable output', SPAWN_ERROR: 'could not start', RUNNER_UNAVAILABLE: 'runner unavailable', ABORTED: 'stopped',
};
/** "Linters: 3 of 9 applicable tools ran ..." — a skipped or failed tool is never shown as clean. */
function linterLine(result) {
  const coverage = result.linters;
  if (!coverage) return null;
  if (coverage.status === 'DISABLED') return `Linters: off (${coverage.disabledBy === 'OPERATOR' ? 'REVIEW_LINTERS_ENABLED=false' : 'disabled in .aipr.yml'}).`;
  if (!coverage.tools.length) return 'Linters: no supported tool applies to the changed file types.';
  const ran = coverage.tools.filter(t => t.status === 'RAN');
  const notRun = coverage.tools.filter(t => t.status !== 'RAN');
  return `Linters: ${ran.length} of ${coverage.tools.length} applicable tools ran${ran.length ? ` (${ran.map(t => oneLine(t.id)).join(', ')})` : ''}.`
    + (notRun.length ? ` Not run: ${notRun.map(t => `${oneLine(t.id)} (${LINTER_REASONS[t.reason] ?? 'not run'})`).join(', ')}. A tool that did not run is not a clean result.` : '');
}
const fromModel = f => !f.source || f.source === 'LLM' || (f.sources ?? []).includes('LLM');
/** Model findings only reach the list after the second check confirms them; scanner hits are rule matches. */
function checkLabel(finding, checked) {
  if (finding.source === 'rule-check') return `rule check ${finding.ruleKeys?.[0] ?? ''}, deterministic`;
  if (fromModel(finding)) return checked ? 'double-checked' : 'not double-checked';
  return `found by ${SCANNERS[finding.source] ?? 'a scanner'}, not double-checked`;
}
/** One sentence on the second pass, or that it did not run. */
function checkLine(result) {
  const reports = result.coverage?.findingVerifications ?? [];
  const sum = key => reports.reduce((n, r) => n + r[key], 0);
  if (!reports.length) return result.findings.some(fromModel) ? 'Double-check: off. The model findings above were not checked a second time.' : null;
  const undecided = sum('unverifiable');
  return `Double-check: ${sum('candidates')} proposed finding${sum('candidates') === 1 ? ' was' : 's were'} checked a second time against the code. `
    + `${sum('confirmed')} kept, ${sum('rejected')} dropped as unsupported, ${undecided} could not be decided${undecided && result.possible?.length ? ' (under Worth a look)' : ''}. A second model pass, not proof.`;
}
/** "Reviewed 14 of 18 changed files." plus why the rest were not reviewed. */
function coverageLine(result) {
  const files = result.coverage?.files;
  if (!files) return `Coverage: ${result.includedFiles.length} files sent for review, ${result.ignoredFiles.length} ignored by rules.`;
  const reviewed = files.filter(f => f.status === 'REVIEWED').length, reasons = new Map();
  for (const f of files) if (f.status !== 'REVIEWED') {
    const why = f.status === 'FAILED' ? 'failed (see below)' : f.status === 'PENDING' ? 'not reached' : skipLabel(f.reason);
    reasons.set(why, (reasons.get(why) ?? 0) + 1);
  }
  return `Coverage: Reviewed ${reviewed} of ${files.length} changed file${files.length === 1 ? '' : 's'}.`
    + (reasons.size ? ` Not reviewed: ${[...reasons].map(([why, n]) => `${n} ${why}`).join('; ')}.` : '');
}

const PROOF_LABEL = { VERIFIED: 'proven by a failing test', REFUTED: 'refuted: the test passed', UNVERIFIABLE: 'could not be tested' };
/** Proof label, reason and (for verified findings) the failing test output; empty when --prove was not used. */
function proofLines(finding) {
  const p = finding.proof;
  if (!p) return [];
  const lines = [`  Proof: ${PROOF_LABEL[p.verdict] ?? oneLine(p.verdict)} — ${oneLine(p.reason)}${p.sandbox ? ` [sandbox: ${oneLine(p.sandbox)}]` : ''}`];
  if (p.verdict === 'VERIFIED' && p.output) lines.push(...String(p.output).split('\n').slice(0, 12).map(l => `    | ${oneLine(l)}`).filter(l => l.trim() !== '|'));
  return lines;
}
function sandboxSummary(p) {
  const parts = Object.entries(p.sandboxes ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`);
  return parts.length ? ` Sandbox: ${parts.join(', ')}${p.sandboxes.container === 0 && (p.sandboxes.process || p.sandboxes.none) ? ' (no container: tests could read your files)' : ''}.` : '';
}
function proofSummary(result) {
  const p = result.proof;
  if (!p) return null;
  return `Proof: ${p.VERIFIED} proven, ${p.REFUTED} refuted, ${p.UNVERIFIABLE} could not be tested (policy ${p.policy}${p.hidden ? `; ${p.hidden} hidden` : ''}). Tests ran model-written code in a temporary copy.${sandboxSummary(p)}`;
}

function formatText({ collected, result, provider, model, rulesFile }) {
  const lines = [];
  const checked = (result.coverage?.findingVerifications ?? []).length > 0;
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
    const confidence = require('./skeptic.cjs').label(finding);
    lines.push(`[${finding.priority}] ${finding.filePath}:${finding.lineNumber} · ${finding.agentType}${finding.corroborated ? ' · corroborated' : ''} · ${checkLabel(finding, checked)}${confidence ? ' · ' + confidence : ''}`);
    lines.push(`  ${oneLine(finding.issue)}`);
    if (finding.fingerprint) lines.push(`  id: ${finding.fingerprint} (not a problem? pullpilot findings dismiss ${finding.fingerprint} --reason "...")`);
    lines.push(...proofLines(finding));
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
  lines.push(...require('./skeptic.cjs').textLines(result, oneLine));
  if (result.suppressed) lines.push(require('./history.cjs').formatSuppressed(result.suppressed));
  if (result.risk) lines.push(`Risk: ${result.risk.verdict} (score ${result.risk.score})`);
  lines.push(coverageLine(result));
  const check = checkLine(result);
  if (check) lines.push(check);
  const lint = linterLine(result);
  if (lint) lines.push(lint);
  if (result.ruleChecks) lines.push(`Rule checks: ${result.ruleChecks.violations} violation${result.ruleChecks.violations === 1 ? '' : 's'} from ${result.ruleChecks.checksRun} deterministic check${result.ruleChecks.checksRun === 1 ? '' : 's'} (${result.ruleChecks.file}), no model used.`);
  const proof = proofSummary(result);
  if (proof) lines.push(proof);
  for (const report of result.coverage?.investigations ?? []) lines.push(`Investigation: ${report.status} · ${report.requests} model requests, ${report.toolCalls} tool requests${report.reasons.length ? ' · ' + report.reasons.join(', ') : ''}. Background files are not counted as reviewed.`);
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
  const reports = require('./reports.cjs');
  const { cell, code } = reports;
  const { collected, result, provider, model } = payload;
  return ['# Pull Pilot review', '', `${cell(describeTarget(collected))} · ${cell(provider)} (${cell(model)})`, '',
    '## Findings', '', ...(result.findings.length ? result.findings.flatMap(f => [
      `- **${cell(f.priority)}** ${code(f.filePath + ':' + f.lineNumber)} — ${cell(f.agentType)} (${cell(checkLabel(f, (result.coverage?.findingVerifications ?? []).length > 0))}${f.confidenceScore === undefined ? '' : '; ' + cell(require('./skeptic.cjs').label(f))}): ${cell(f.issue)}`,
      ...(f.proof ? [`  Proof: ${cell(PROOF_LABEL[f.proof.verdict] ?? f.proof.verdict)} — ${cell(f.proof.reason)}${f.proof.sandbox ? ` [sandbox: ${cell(f.proof.sandbox)}]` : ''}`, ...(f.proof.verdict === 'VERIFIED' && f.proof.test ? ['', '  Test:', '', reports.fence(f.proof.test).replace(/^/gm, '  '), '', '  Output:', '', reports.fence(String(f.proof.output ?? '').slice(0, 2000)).replace(/^/gm, '  ')] : [])] : []),
      ...(f.suggestion ? [`  Suggestion: ${cell(f.suggestion)}`] : []),
    ]) : [result.failures.length || result.coverage?.status === 'PARTIAL' ? 'No confirmed findings; review is incomplete.' : 'No confirmed findings.']), '',
    ...(result.secondLook?.length ? [`## Worth a second look (${result.secondLook.length})`, '', ...result.secondLook.flatMap(f => [
      `- **${cell(f.priority)}** ${code(f.filePath + ':' + f.lineNumber)} — ${cell(f.agentType)} (${cell(require('./skeptic.cjs').label(f))}): ${cell(f.issue)}`,
      ...(f.skeptic?.reasoning ? [`  Skeptic: ${cell(f.skeptic.reasoning)}`] : []),
      ...(f.skeptic?.counterEvidence ?? []).map(c => `  Counter-evidence ${code(c.path + ':' + c.startLine + '-' + c.endLine)}: ${cell(c.quote)}`)]), ''] : []),
    ...(result.droppedUnsupported?.length ? [`${result.droppedUnsupported.length} dropped as unsupported: ${result.droppedUnsupported.map(d => cell(d.filePath + ':' + d.lineNumber + ' (' + d.reason + ')')).join('; ')}`, ''] : []),
    '## Worth a look', '', ...(result.possible?.length ? result.possible.map(f => `- ${code(f.filePath + ':' + f.lineNumber)}: ${cell(f.issue)} — missing evidence: ${cell(f.uncertainty || 'not established')}`) : ['None.']), '',
    '## Coverage', '', '| File | Status | Reason |', '| --- | --- | --- |',
    ...(result.coverage?.files ?? []).map(f => `| ${code(f.path)} | ${cell(f.status)} | ${cell(f.reason || '')} |`), '',
    ...result.failures.map(f => `- Failed ${f.paths.map(code).join(', ')}: ${cell(f.message)}`), '',
    ...formatText(payload).split('\n').filter(line => /^(Coverage:|Investigation:|Double-check:|Additional search:|Risk:|Linters:|Rule checks:|Skeptic:|Proof:|\d+ finding)/.test(line)).map(cell), ''].join('\n');
}

module.exports = { describeTarget, oneLine, skipLabel, whyGrouped, planLines, formatText, formatJson, formatMarkdown };
