'use strict';

// Enforcement for keyless delegate mode. The coding agent does the review; this module checks, without any model,
// that every planned group was marked and that every finding it submitted carries a skeptic verdict.
// It proves coverage was marked and verdicts attached. It cannot prove the agent read carefully.

const { createHash } = require('node:crypto');
const ledger = require('./ledger.cjs');
const skeptic = require('./skeptic.cjs');
const history = require('./history.cjs');
const safety = require('./safety.cjs');
const checks = require('./checks.cjs');

const EXIT_INCOMPLETE = 4;
const LIMITS = Object.freeze({ maxInputBytes: 1024 * 1024, maxFindingsPerSubmit: 200, maxStored: 2000, maxIssue: 2000, maxSuggestion: 1000,
  maxQuote: 400, maxQuotes: 5, maxReasoning: 400, maxCounter: 5, maxProblems: 20 });
const SEVERITIES = checks.SEVERITIES;
const CATEGORIES = ['SECURITY', 'BUG', 'CORRECTNESS', 'PERFORMANCE', 'ARCHITECTURE', 'MAINTAINABILITY', 'STYLE', 'TESTING'];
const FINDING_KEYS = ['id', 'groupId', 'file', 'line', 'severity', 'category', 'issue', 'suggestion', 'evidence', 'skeptic'];
const SKEPTIC_KEYS = ['verdict', 'counterEvidence', 'reasoning', 'confidence'];
const COUNTER_KEYS = ['path', 'startLine', 'endLine', 'quote', 'kind'];

/** A problem the caller can fix (bad JSON, unknown group, no plan). The CLI reports it as bad usage, exit 2. */
class DelegateUsageError extends Error {}

const sha = value => createHash('sha256').update(value).digest('hex');
const squash = skeptic.squash;
const rankOf = severity => SEVERITIES.indexOf(severity);

/** Hash of each file's diff chunk after the plan's filters: what "the file as reviewed" means for a diff target. */
function chunkShas({ backend, collected, aiprConfig }) {
  const { DiffFilterService } = backend('services/diff-filter.service.js');
  const filtered = DiffFilterService.filterDiff(collected.diff, aiprConfig).filteredDiff;
  const shas = new Map();
  for (const chunk of filtered.trim() ? DiffFilterService.splitDiffByFile(filtered) : []) shas.set(chunk.filename.replace(/^\.\//, ''), sha(chunk.content));
  return shas;
}

/** Options that rebuild the target a plan was made for, so submit and finish need no target flags. */
function targetOptions(target) {
  if (target?.mode === 'commit') return { commit: target.commit };
  if (target?.mode === 'range') return { from: target.from, to: target.to };
  if (target?.mode === 'staged') return { staged: true };
  return {};
}

/** Remembers the groups a manifest handed out, replacing the previous plan. Findings from earlier plans are kept. */
function recordPlan(root, { payload, shas }, env = process.env) {
  const at = new Date().toISOString();
  return ledger.update(root, data => {
    const state = data.delegate ??= { findings: {} };
    state.plan = { plannedAt: at, target: payload.target, minConfidence: payload.secondPass?.minConfidence ?? skeptic.DEFAULTS.minConfidence,
      excluded: (payload.files ?? []).filter(file => file.status === 'SKIPPED').map(file => file.path),
      groups: Object.fromEntries((payload.groups ?? []).map(group => [group.id, { paths: group.paths, readCommand: group.readCommand,
        shas: Object.fromEntries(group.paths.map(p => [p, shas.get(p) ?? null])) }])) };
  }, env);
}

/** Notes that an agent read one group, so `ledger mark` accepts it; the hashes are the diff hashes at read time. */
function recordRead(root, { groupId, paths, shas }, env = process.env) {
  return ledger.recordHandout(root, { groupId, scope: 'delegate', delegate: true, files: paths.map(path => ({ path, sha256: shas.get(path) ?? null })) }, env);
}

const stateOf = data => data.delegate ?? { findings: {} };

function resolveGroup(plan, id) {
  if (plan.groups[id]) return id;
  const matches = String(id).length >= 8 ? Object.keys(plan.groups).filter(key => key.startsWith(id) || key.replace(/^g_/, '').startsWith(id)) : [];
  return matches.length === 1 ? matches[0] : null;
}

const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;

/** Strict shape check of the submitted JSON. Returns { findings, problems }; nothing is stored when there are problems. */
function parseSubmission(text, plan, { categories = CATEGORIES, severities = SEVERITIES } = {}) {
  let input;
  try { input = JSON.parse(text); } catch (error) { throw new DelegateUsageError(`The findings are not valid JSON (${error.message}). Send a JSON array, or {"findings":[...]}. See docs/delegate-enforcement.md.`); }
  const list = Array.isArray(input) ? input : isObject(input) && Array.isArray(input.findings) && Object.keys(input).every(k => k === 'findings' || k === 'schemaVersion') ? input.findings : null;
  if (!list) throw new DelegateUsageError('The findings must be a JSON array, or an object {"findings":[...]}.');
  if (list.length > LIMITS.maxFindingsPerSubmit) throw new DelegateUsageError(`At most ${LIMITS.maxFindingsPerSubmit} findings per submit (got ${list.length}). Submit them in several calls.`);
  const problems = [], findings = [];
  const bad = (index, message) => { if (problems.length < LIMITS.maxProblems) problems.push(`finding ${index + 1}: ${message}`); };
  list.forEach((raw, index) => {
    if (!isObject(raw)) return bad(index, 'must be an object.');
    const unknown = Object.keys(raw).filter(key => !FINDING_KEYS.includes(key));
    if (unknown.length) return bad(index, `unknown field${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} (allowed: ${FINDING_KEYS.join(', ')}).`);
    const before = problems.length;
    const groupId = hasText(raw.groupId) ? resolveGroup(plan, raw.groupId.trim()) : null;
    if (!hasText(raw.groupId)) bad(index, 'groupId is required.');
    else if (!groupId) bad(index, `groupId ${raw.groupId} is not a group of the current plan (run pullpilot delegate review --json for the group ids).`);
    let file = null;
    try { file = history.normalizePath(raw.file); } catch { bad(index, 'file must be a path inside the repository.'); }
    if (!Number.isInteger(raw.line) || raw.line < 1) bad(index, 'line must be a whole number of at least 1.');
    const severity = String(raw.severity ?? '').toUpperCase();
    if (!severities.includes(severity)) bad(index, `severity must be one of ${severities.join(', ')}.`);
    const category = String(raw.category ?? '').toUpperCase();
    if (!categories.includes(category)) bad(index, `category must be one of ${categories.join(', ')}.`);
    if (!hasText(raw.issue) || raw.issue.length > LIMITS.maxIssue) bad(index, `issue is required, at most ${LIMITS.maxIssue} characters.`);
    if (raw.suggestion !== undefined && (typeof raw.suggestion !== 'string' || raw.suggestion.length > LIMITS.maxSuggestion)) bad(index, `suggestion must be text of at most ${LIMITS.maxSuggestion} characters.`);
    if (raw.id !== undefined && (typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > 64)) bad(index, 'id must be text of at most 64 characters.');
    const quotes = raw.evidence === undefined ? [] : raw.evidence;
    if (!Array.isArray(quotes) || quotes.length > LIMITS.maxQuotes || quotes.some(q => typeof q !== 'string' || !q.trim() || q.length > LIMITS.maxQuote)) bad(index, `evidence must be a list of at most ${LIMITS.maxQuotes} quotes of at most ${LIMITS.maxQuote} characters each.`);
    let verdictBlock = null;
    if (raw.skeptic !== undefined && raw.skeptic !== null) {
      const s = raw.skeptic;
      if (!isObject(s)) bad(index, 'skeptic must be an object.');
      else {
        const extra = Object.keys(s).filter(key => !SKEPTIC_KEYS.includes(key));
        const verdict = String(s.verdict ?? '').toLowerCase();
        if (extra.length) bad(index, `unknown skeptic field${extra.length > 1 ? 's' : ''} ${extra.join(', ')}.`);
        if (!skeptic.VERDICTS.includes(verdict)) bad(index, `skeptic.verdict must be one of ${skeptic.VERDICTS.join(', ')}.`);
        if (typeof s.confidence !== 'number' || !(s.confidence >= 0 && s.confidence <= 1)) bad(index, 'skeptic.confidence must be a number from 0 to 1.');
        const counter = s.counterEvidence === undefined ? [] : s.counterEvidence;
        if (!Array.isArray(counter) || counter.length > LIMITS.maxCounter || counter.some(c => !isObject(c) || Object.keys(c).some(key => !COUNTER_KEYS.includes(key)))) bad(index, `skeptic.counterEvidence must be a list of at most ${LIMITS.maxCounter} {path,startLine,endLine,quote,kind} objects.`);
        if (s.reasoning !== undefined && typeof s.reasoning !== 'string') bad(index, 'skeptic.reasoning must be text.');
        verdictBlock = { verdict, counterEvidence: Array.isArray(counter) ? counter : [], reasoning: s.reasoning ?? '', confidence: s.confidence };
      }
    }
    if (problems.length === before) findings.push({ id: raw.id?.trim(), groupId, filePath: file, lineNumber: raw.line, priority: severity, agentType: category,
      issue: raw.issue, suggestion: raw.suggestion ?? '', quotes, skeptic: verdictBlock });
  });
  return { findings, problems };
}

/** Deterministic checks on one finding, using skeptic.cjs's own rules. Raw quotes are used here and never stored. */
async function validate(finding, read) {
  const cache = new Map();
  const evidence = await skeptic.checkFinderEvidence({ filePath: finding.filePath, lineNumber: finding.lineNumber, issue: finding.issue, suggestion: finding.suggestion }, read, cache);
  if (!evidence.valid) return { ...evidence, ignoredQuotes: 0 };
  const content = squash(await read(finding.filePath));
  let penalty = evidence.penalty ?? 0, ignoredQuotes = 0;
  for (const quote of finding.quotes) {
    const wanted = squash(quote);
    if (wanted.length < 3 || content.includes(wanted)) continue;
    const kind = skeptic.classifyUnmatchedQuote(wanted, [content]);
    if (kind === 'altered') return { valid: false, reason: `quoted evidence "${wanted.slice(0, 60)}" is not in ${finding.filePath}`, ignoredQuotes };
    if (kind === 'borderline') penalty = Math.max(penalty, 0.15); else ignoredQuotes++;
  }
  return { valid: true, ...(penalty ? { penalty } : {}), ignoredQuotes };
}

/** Scores a verdict the same way skeptic.cjs does. The agent's own confidence can only lower the score. */
async function judge(finding, read, evidence) {
  const block = finding.skeptic;
  if (!block) return { skeptic: null, confidenceScore: null, basis: [] };
  const interpreted = await skeptic.interpretVerdict({ verdict: block.verdict, counterEvidence: block.counterEvidence, reasoning: block.reasoning }, read);
  if (!interpreted) return { skeptic: null, confidenceScore: null, basis: [], note: 'a weakened verdict needs counter-evidence or reasoning' };
  const scored = skeptic.scoreFinding({ finding: { priority: finding.priority }, verdict: interpreted.verdict, evidenceValid: evidence.valid,
    evidencePenalty: evidence.penalty ?? 0, citedCounterEvidence: interpreted.counterEvidence.length > 0 });
  const confidenceScore = Math.min(scored.confidence, block.confidence);
  return { skeptic: { ...interpreted, claimedConfidence: block.confidence }, confidenceScore, basis: scored.basis,
    ...(confidenceScore < scored.confidence ? { note: 'the agent claimed lower confidence than the rules compute; the lower value is used' } : {}) };
}

const redactText = (text, counter) => { const out = safety.redact(String(text ?? '')); counter.n += out.redactions; return out.diff; };

/**
 * Validates and stores findings. `readFile(path)` returns the reviewed revision's text or null.
 * Resubmitting the same finding (same fingerprint) replaces it, so a retry never duplicates.
 */
async function submit({ root, text, readFile, env = process.env, taxonomy }) {
  const data = ledger.load(root, env);
  const plan = stateOf(data).plan;
  if (!plan) throw new DelegateUsageError('No delegate plan is recorded. Run pullpilot delegate review --json first (with your target flags), review the groups, then submit.');
  if (Buffer.byteLength(text) > LIMITS.maxInputBytes) throw new DelegateUsageError(`The findings file is over ${LIMITS.maxInputBytes} bytes. Submit fewer findings per call.`);
  const { findings, problems } = parseSubmission(text, plan, taxonomy);
  if (problems.length) throw new DelegateUsageError(`The findings were not stored. Fix these and submit again:\n${problems.map(p => '  - ' + p).join('\n')}`);
  const memo = new Map();
  const read = async path => { if (!memo.has(path)) memo.set(path, await Promise.resolve().then(() => readFile(history.normalizePath(path))).catch(() => null)); return memo.get(path); };
  const records = [], redactions = { n: 0 };
  for (const finding of findings) {
    const content = await read(finding.filePath);
    const fp = history.fingerprint({ category: finding.agentType, filePath: finding.filePath, content, lineNumber: finding.lineNumber, issue: finding.issue });
    const evidence = await validate(finding, read);
    const verdict = await judge(finding, read, evidence);
    const counterEvidence = (verdict.skeptic?.counterEvidence ?? []).map(c => ({ ...c, quote: redactText(c.quote, redactions) }));
    records.push({ fingerprint: fp.id, id: finding.id, groupId: finding.groupId, filePath: finding.filePath, lineNumber: finding.lineNumber,
      priority: finding.priority, agentType: finding.agentType,
      issue: redactText(finding.issue, redactions), suggestion: redactText(finding.suggestion, redactions),
      evidenceQuotes: finding.quotes.map(q => redactText(q, redactions)),
      evidence: { valid: evidence.valid, ...(evidence.reason ? { reason: evidence.reason } : {}), ...(evidence.penalty ? { penalty: evidence.penalty } : {}), ignoredQuotes: evidence.ignoredQuotes },
      skeptic: verdict.skeptic ? { ...verdict.skeptic, counterEvidence, reasoning: redactText(verdict.skeptic.reasoning, redactions) } : null,
      confidenceScore: verdict.confidenceScore, basis: verdict.basis, ...(verdict.note ? { note: verdict.note } : {}) });
  }
  const outcome = ledger.update(root, current => {
    const state = current.delegate ??= { findings: {} };
    const counts = { added: 0, updated: 0, unchanged: 0 };
    for (const record of records) {
      const old = state.findings[record.fingerprint];
      const { submittedAt, ...oldBody } = old ?? {};
      if (!old && Object.keys(state.findings).length >= LIMITS.maxStored) throw new DelegateUsageError(`The run already holds ${LIMITS.maxStored} findings. Finish it before submitting more.`);
      if (!old) counts.added++; else if (JSON.stringify(oldBody) === JSON.stringify(record)) { counts.unchanged++; continue; } else counts.updated++;
      state.findings[record.fingerprint] = { ...record, submittedAt: new Date().toISOString() };
    }
    return counts;
  }, env);
  const missingVerdict = records.filter(r => !r.skeptic);
  return { schemaVersion: 1, mode: 'delegate-submit', received: records.length, ...outcome, redactions: redactions.n,
    missingVerdict: missingVerdict.map(r => ({ path: r.filePath, line: r.lineNumber, id: r.fingerprint, ...(r.note ? { reason: r.note } : {}) })),
    invalidEvidence: records.filter(r => !r.evidence.valid).map(r => ({ path: r.filePath, line: r.lineNumber, id: r.fingerprint, reason: r.evidence.reason })),
    next: 'Run pullpilot delegate finish when every group is marked and every finding has a verdict.' };
}

function formatSubmit(result) {
  const lines = [`Stored ${result.received} finding${result.received === 1 ? '' : 's'} (${result.added} new, ${result.updated} updated, ${result.unchanged} unchanged).`];
  if (result.redactions) lines.push(`${result.redactions} secret-like value${result.redactions === 1 ? '' : 's'} redacted before storing.`);
  for (const item of result.missingVerdict) lines.push(`MISSING VERDICT: ${item.path}:${item.line} (${item.id}) has no usable skeptic verdict${item.reason ? ' — ' + item.reason : ''}. Resubmit it with skeptic.verdict; finish will refuse until it has one.`);
  for (const item of result.invalidEvidence) lines.push(`Evidence not found: ${item.path}:${item.line} (${item.id}) — ${item.reason}. It will be reported as dropped as unsupported.`);
  lines.push(result.next, '');
  return lines.join('\n');
}

/** Reads the current diff hashes against the recorded plan and ledger; returns what is still missing. */
async function evaluate({ root, currentShas, env = process.env, minConfidence, failOn, ruleFindings = [], dismissed, hideSecondLook = false, failOnSecondLook = false }) {
  const data = ledger.load(root, env);
  const state = stateOf(data), plan = state.plan;
  if (!plan) throw new DelegateUsageError('No delegate plan is recorded. Run pullpilot delegate review --json first, then review, mark and submit.');
  const floor = minConfidence ?? plan.minConfidence ?? skeptic.DEFAULTS.minConfidence;
  const ids = Object.keys(plan.groups);
  const unread = [], unmarked = [], stale = [], skipped = [], failed = [];
  let reviewed = 0;
  const command = id => plan.groups[id].readCommand ?? ['pullpilot', 'delegate', 'review', '--group', id, '--json'];
  for (const id of ids) {
    const entry = data.groups[id];
    if (!entry || !entry.delegate) { unread.push({ id, paths: plan.groups[id].paths, command: command(id) }); continue; }
    if (entry.status === 'pending') { unmarked.push({ id, paths: entry.paths }); continue; }
    if (entry.status === 'skipped' || entry.status === 'failed') { (entry.status === 'skipped' ? skipped : failed).push({ id, reason: entry.reason }); continue; }
    const changed = entry.paths.filter(p => (currentShas.get(p) ?? null) !== (entry.shas[p] ?? null));
    if (changed.length) stale.push({ id, paths: changed, command: command(id) }); else reviewed++;
  }
  const all = Object.values(state.findings).filter(f => plan.groups[f.groupId]);
  const notInPlan = Object.keys(state.findings).length - all.length;
  const missingVerdict = all.filter(f => !f.skeptic);
  const suppressedItems = [], live = [];
  for (const finding of all) {
    const hit = dismissed.get(finding.fingerprint);
    if (hit) suppressedItems.push({ id: finding.fingerprint, filePath: finding.filePath, lineNumber: finding.lineNumber, reason: hit.reason }); else live.push(finding);
  }
  const verdicted = live.filter(f => f.skeptic);
  const view = f => ({ id: f.fingerprint, ...(f.id ? { clientId: f.id } : {}), groupId: f.groupId, filePath: f.filePath, lineNumber: f.lineNumber, priority: f.priority, agentType: f.agentType,
    issue: f.issue, suggestion: f.suggestion, verdict: f.skeptic?.verdict ?? null, confidenceScore: f.confidenceScore, counterEvidence: f.skeptic?.counterEvidence ?? [],
    reasoning: f.skeptic?.reasoning ?? '', ...(f.evidence?.valid === false ? { evidenceProblem: f.evidence.reason } : {}), source: 'agent' });
  const rank = (a, b) => rankOf(a.priority) - rankOf(b.priority) || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber;
  // Same three-way split as the review skeptic: main list, "second look" below the floor, dropped when the quoted evidence is not in the file.
  const split = skeptic.partition(verdicted.map(f => { const v = view(f);
    return { ...v, skeptic: { verdict: f.evidence?.valid === false ? 'invalid_evidence' : v.verdict, reasoning: v.evidenceProblem ?? '' } }; }), { minConfidence: floor });
  const stripVerdict = ({ skeptic: _unused, ...f }) => f;
  const visible = split.main.map(stripVerdict).sort(rank);
  const secondLookAll = split.secondLook.map(stripVerdict);
  const secondLook = hideSecondLook ? [] : secondLookAll;
  const droppedUnsupported = split.dropped;
  const rule = ruleFindings.map(f => ({ id: null, groupId: null, filePath: f.filePath, lineNumber: f.lineNumber, priority: f.priority, agentType: f.agentType ?? 'RULE',
    issue: f.issue, suggestion: f.suggestion ?? '', verdict: 'proven', confidenceScore: 1, counterEvidence: [], reasoning: '', source: 'rule-check' }));
  const ranked = [...visible, ...rule].sort(rank);
  const missing = [];
  for (const g of unread) missing.push(`group ${g.id} was never read (${g.paths.length} file${g.paths.length === 1 ? '' : 's'}). Read it with: ${g.command.join(' ')}`);
  for (const g of unmarked) missing.push(`group ${g.id} was read but never marked. Run: pullpilot ledger mark ${g.id} --reviewed (or --skipped "<reason>" / --failed "<reason>")`);
  for (const g of stale) missing.push(`group ${g.id} was marked reviewed but ${g.paths.join(', ')} changed since. Re-read it with: ${g.command.join(' ')}, then mark it again`);
  for (const f of missingVerdict) missing.push(`finding ${f.filePath}:${f.lineNumber} (${f.fingerprint}) has no skeptic verdict. Resubmit it with skeptic.verdict upheld|weakened|refuted and confidence`);
  const complete = missing.length === 0;
  const verified = missingVerdict.length === 0;
  // --fail-on counts the main list (and rule checks) only; --fail-on-second-look adds the doubtful ones.
  const counted = failOnSecondLook ? [...ranked, ...secondLookAll] : ranked;
  const failing = failOn ? counted.filter(f => rankOf(f.priority) <= rankOf(failOn)).length : 0;
  const summary = `${reviewed} of ${ids.length} groups reviewed${skipped.length || failed.length ? ` (${skipped.length} skipped, ${failed.length} failed, with reasons)` : ''}, `
    + `${ranked.length} finding${ranked.length === 1 ? '' : 's'}, ${verified ? 'all verified' : `${missingVerdict.length} without a verdict`}.`;
  return { schemaVersion: 1, mode: 'delegate-finish', status: complete ? 'COMPLETE' : 'INCOMPLETE', complete, summary, target: plan.target, minConfidence: floor,
    groups: { planned: ids.length, reviewed, skipped, failed, unread: unread.map(g => g.id), unmarked: unmarked.map(g => g.id), stale: stale.map(g => ({ id: g.id, paths: g.paths })) },
    missing, findings: ranked, secondLook, secondLookCount: secondLookAll.length, secondLookHidden: hideSecondLook ? secondLookAll.length : 0, droppedUnsupported,
    /* deprecated alias of secondLook */ hiddenLowConfidence: secondLook, missingVerdict: missingVerdict.map(view),
    suppressed: { count: suppressedItems.length, items: suppressedItems.slice(0, 50) },
    ruleChecks: { count: rule.length }, notInPlan, failOn: failOn ?? null, failing };
}

/** 0 complete, 3 --fail-on matched, 4 incomplete (also with --allow-incomplete, which never returns 0). */
function exitCode(report) {
  if (!report.complete) return EXIT_INCOMPLETE;
  return report.failing ? require('./hook.cjs').EXIT_FINDINGS : 0;
}

const oneLine = text => squash(text).slice(0, 300);

function formatFinish(report, { allowIncomplete = false } = {}) {
  const lines = [];
  if (!report.complete) {
    lines.push(allowIncomplete ? '*** INCOMPLETE REVIEW — DO NOT REPORT THIS AS DONE ***' : 'Pull Pilot delegate finish: REFUSED. The review is not complete.',
      'Still missing:', ...report.missing.map(m => '  - ' + m), '');
    if (!allowIncomplete) lines.push('Fix the list above and run pullpilot delegate finish again. To see the partial report anyway: --allow-incomplete (still exits 4).', '');
  }
  if (report.complete || allowIncomplete) {
    lines.push(`Pull Pilot delegate review · ${report.summary}`, '');
    for (const f of report.findings) {
      lines.push(`[${f.priority}] ${f.filePath}:${f.lineNumber} · ${f.agentType} · ${f.source === 'rule-check' ? 'rule check (proven)' : `skeptic ${f.verdict}, confidence ${f.confidenceScore}`}`, `  ${oneLine(f.issue)}`);
      for (const c of f.counterEvidence) lines.push(`  Counter-evidence ${c.path}:${c.startLine}-${c.endLine}: ${oneLine(c.quote)}`);
    }
    if (report.findings.length) lines.push('');
    if (report.secondLook.length) {
      lines.push(`Worth a second look (${report.secondLook.length}): below the ${report.minConfidence} confidence floor, so not in the main list. Doubtful, not dismissed.`);
      for (const f of report.secondLook) lines.push(`  [${f.priority}] ${f.filePath}:${f.lineNumber} · ${f.verdict}, confidence ${f.confidenceScore}: ${oneLine(f.issue).slice(0, 120)}`);
      lines.push('');
    }
    if (report.secondLookHidden) lines.push(`${report.secondLookHidden} finding${report.secondLookHidden === 1 ? '' : 's'} worth a second look not shown (--hide-second-look; confidence below ${report.minConfidence}). Remove the flag to list them.`, '');
    if (report.droppedUnsupported.length) lines.push(`${report.droppedUnsupported.length} dropped as unsupported: ${report.droppedUnsupported.map(d => `${d.filePath}:${d.lineNumber} (${d.reason})`).join('; ')}`, '');
    if (report.suppressed.count) lines.push(`Dismissed earlier: ${report.suppressed.count} finding${report.suppressed.count === 1 ? '' : 's'} suppressed (pullpilot findings list; restore with pullpilot findings restore <id>).`);
    if (report.ruleChecks.count) lines.push(`${report.ruleChecks.count} rule-check finding${report.ruleChecks.count === 1 ? '' : 's'} included (deterministic, no model).`);
    for (const g of [...report.groups.skipped, ...report.groups.failed]) lines.push(`Not reviewed: group ${g.id} was ${report.groups.skipped.includes(g) ? 'skipped' : 'failed'}: ${oneLine(g.reason)}`);
    if (report.notInPlan) lines.push(`${report.notInPlan} stored finding${report.notInPlan === 1 ? '' : 's'} belong to an older plan and are not counted.`);
    if (report.failOn) lines.push(report.failing ? `Failing: ${report.failing} finding${report.failing === 1 ? '' : 's'} at or above ${report.failOn.toLowerCase()}.` : `Passing: nothing at or above ${report.failOn.toLowerCase()}.`);
    lines.push('This proves every group was marked and every finding has a verdict. It does not prove the review was careful.');
  }
  return lines.join('\n') + '\n';
}

/** The protocol text for plans and agent skills. */
const PROTOCOL = Object.freeze({
  steps: ['Read each group with its readCommand and review it.',
    'Run pullpilot ledger mark <group> --reviewed (or --skipped "<reason>" / --failed "<reason>") for every group.',
    'Write each finding with its skeptic verdict as JSON and run pullpilot delegate submit --file <findings.json> (or - for stdin).',
    'Run pullpilot delegate finish [--fail-on <severity>]. It refuses (exit 4) until every group is marked and every finding has a verdict.'],
  schema: '{"findings":[{"groupId":"g_…","file":"src/a.js","line":12,"severity":"HIGH","category":"BUG","issue":"…","evidence":["exact code"],'
    + '"skeptic":{"verdict":"upheld|weakened|refuted","counterEvidence":[{"path":"…","startLine":1,"endLine":2,"quote":"exact text"}],"confidence":0.7}}]}',
});

/** The exact finish protocol, as plain text for a group payload. */
function protocolText(targetArgs = []) {
  const target = targetArgs.length ? ' ' + targetArgs.join(' ') : '';
  return `FINISH PROTOCOL (enforced by the CLI)
${PROTOCOL.steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}
Findings JSON: ${PROTOCOL.schema}
Every finding needs a skeptic verdict. A refuted verdict without a quoted counter-evidence line is downgraded to weakened.
Finish: pullpilot delegate finish${target} exits 0 only when complete, 3 when --fail-on matches, 4 when groups or verdicts are missing. Never report the review as done on exit 4.
`;
}

module.exports = { protocolText, EXIT_INCOMPLETE, LIMITS, CATEGORIES, PROTOCOL, DelegateUsageError, chunkShas, targetOptions, recordPlan, recordRead,
  parseSubmission, validate, submit, formatSubmit, evaluate, exitCode, formatFinish, loadDismissed: root => new Map(history.loadDismissed(root).map(e => [e.id, e])) };
