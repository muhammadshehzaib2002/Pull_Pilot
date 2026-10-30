'use strict';
// Diagnostic follow-up to the frozen public-fix pairs. No new answer-key hints,
// prompt changes, extra model pass, API fallback or automatic request retries.
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { read, sha, writeJson, cliArgs } = require('./pr-scale/common.cjs');
const { validateSnapshot } = require('./backend-snapshot.cjs');
const { createCodexPlanProvider } = require('./pr-scale/codex-plan.cjs');
const client = require('./aacr/codex-client.cjs');
const { readPlanLimitsWithRetry } = require('./aacr/codex-limits.cjs');
const root = path.resolve(__dirname, '..');
const CONTRACT = ['benchmarks/pr-scale/codex-plan.cjs', 'benchmarks/aacr/codex-client.cjs',
  'benchmarks/aacr/codex-limits.cjs', 'benchmarks/aacr/codex-output-schema.json',
  'benchmarks/aacr/finding-verification-output-schema.json'];

// Selected after inspecting the first run: diagnostic cases, not a blind holdout.
// Apply the same source ranges to BOTH variants; never inject expected outcomes.
const REPAIRS = [
  { repository: 'go-playground/validator', number: 1660, ranges: [
    ['regexes.go', 120, 140], ['baked_in.go', 175, 190],
    ['baked_in.go', 681, 690], ['util.go', 320, 335]], required: [
    ['regexes.go', 'uLIDRegex                  = lazyRegexCompile(uLIDRegexString)'],
    ['baked_in.go', '"ulid":                          isULID,'],
    ['baked_in.go', 'return fieldMatchesRegexByStringerValOrString(uLIDRegex, fl)'],
    ['util.go', 'return regex.MatchString(fl.Field().String())']] },
  { repository: 'date-fns/date-fns', number: 4179, ranges: [
    ['src/locale/de/_lib/match/index.ts', 96, 136]], required: [
    ['src/locale/de/_lib/match/index.ts', 'month: buildMatchFn({'],
    ['src/locale/de/_lib/match/index.ts', 'matchPatterns: matchMonthPatterns,']] },
  { repository: 'fastify/fast-json-stringify', number: 899, ranges: [
    ['index.js', 533, 734], ['index.js', 790, 846], ['index.js', 860, 925]], required: [
    ['index.js', 'additionalPropertiesSchema !== undefined && additionalPropertiesSchema !== false'],
    ['index.js', 'function buildInnerObject (context, location, objVar)'],
    ['index.js', 'function buildObject (context, location, input)'],
    ['index.js', 'return JSON.stringify(obj)']] },
  { repository: 'urllib3/urllib3', number: 5126, ranges: [
    ['src/urllib3/poolmanager.py', 430, 520], ['src/urllib3/poolmanager.py', 577, 685],
    ['src/urllib3/connectionpool.py', 68, 95], ['src/urllib3/connectionpool.py', 573, 610]], required: [
    ['src/urllib3/poolmanager.py', 'conn = self.connection_from_host(u.host, port=u.port, scheme=u.scheme)'],
    ['src/urllib3/poolmanager.py', 'self.proxy.host, self.proxy.port, self.proxy.scheme, pool_kwargs=pool_kwargs'],
    ['src/urllib3/poolmanager.py', 'def connection_from_host('],
    ['src/urllib3/connectionpool.py', 'self.host = _normalize_host(host, scheme=self.scheme)']] },
];

function backendAt(directory) {
  const snapshot = validateSnapshot(directory);
  return { manifest: snapshot.manifest, backend: name => require(path.join(snapshot.base, name)) };
}

function sourceFor(c, extra) {
  const sources = new Map(c.files.map(f => [f.path, f.after]));
  for (const f of c.context) {
    if (sources.has(f.path)) throw Error('Changed/context file collision');
    sources.set(f.path, f.content);
  }
  for (const f of extra.filter(f => f.repository === c.repository && f.number === c.number)) {
    if (f.before !== f.after || sources.has(f.path)) throw Error('Additional caller must be unchanged and unique');
    sources.set(f.path, f.after);
  }
  return sources;
}

function repairContext(c, original, extra) {
  const context = structuredClone(original);
  const repair = REPAIRS.find(r => r.repository === c.repository && r.number === c.number);
  if (!repair) return context;
  const sources = sourceFor(c, extra), chosen = [], seen = new Map();
  // Small whole-line chunks prevent one large excerpt from hiding all later ones.
  // Exact coordinates are retained, including for unchanged caller files at HEAD.
  function add(filePath, start, end) {
    const content = sources.get(filePath);
    if (content === undefined) throw Error('Missing pinned source: ' + filePath);
    const lines = content.split(/\r?\n/);
    if (start < 1 || end < start || end > lines.length) throw Error('Source range outside pinned file');
    const included = seen.get(filePath) ?? new Set(); seen.set(filePath, included);
    let pending = [], first = 0;
    const flush = () => { if (pending.length) chosen.push({ path: filePath, startLine: first,
      endLine: first + pending.length - 1, totalLines: lines.length, content: pending.join('\n') }); pending = []; };
    for (let n = start; n <= end; n++) {
      if (included.has(n)) { flush(); continue; }
      if (!pending.length) first = n;
      pending.push(lines[n - 1]); included.add(n);
      if (pending.length === 24) flush();
    }
    flush();
  }
  for (const range of repair.ranges) add(...range);
  for (const old of context.changedSource ?? []) {
    const expected = sources.get(old.path)?.split(/\r?\n/).slice(old.startLine - 1, old.endLine).join('\n');
    if (expected !== old.content) throw Error('Original source excerpt mismatch');
    add(old.path, old.startLine, old.endLine);
  }
  context.changedSource = chosen; context.changedSourceIncomplete = true;
  return context;
}

function visibleChecks(c, sources) {
  const repair = REPAIRS.find(r => r.repository === c.repository && r.number === c.number);
  return (repair?.required ?? []).map(([filePath, text]) => ({ path: filePath,
    requiredTextSha256: sha(text), visible: sources.some(s => s.path === filePath && s.content.includes(text)) }));
}

function prepare({ baseline, out, extra: extraPath }) {
  baseline = path.resolve(baseline); out = path.resolve(out);
  const file = n => path.join(out, n);
  if (out === baseline || fs.existsSync(file('plan.private.json'))) throw Error('Use a fresh follow-up plan');
  const oldPlan = read(path.join(baseline, 'plan.private.json'));
  const oldInputs = read(path.join(baseline, 'inputs.private.json'));
  const corpus = read(path.join(baseline, 'corpus.private.json'));
  const extra = read(path.resolve(extraPath));
  const snapshots = read(path.join(baseline, 'snapshots.private.json'));
  if (oldPlan.inputsSha256 !== sha(oldInputs) || oldPlan.corpusSha256 !== sha(corpus)
    || corpus.cases.length !== 20 || new Set(corpus.cases.map(c => c.id)).size !== 20) throw Error('Baseline integrity mismatch');
  const { backend, manifest } = backendAt(path.join(baseline, 'backend'));
  if (sha(manifest) !== sha(oldPlan.backend)) throw Error('Backend differs from baseline');
  for (const e of extra) {
    const s = snapshots.find(s => s.repository === e.repository && s.number === e.number);
    if (!s || e.baseSha !== s.baseSha || e.headSha !== s.headSha || e.before !== e.after) throw Error('Extra source pin mismatch');
  }
  const grouping = backend('services/review-groups.js');
  const Base = backend('services/ai/providers/base.provider.js').BaseAiProvider;
  const dry = new class extends Base {}('');
  const rendered = backend('services/ai/context-prompt.js').contextPromptBundle;
  const visibility = [];
  const inputs = oldInputs.map(i => {
    const c = corpus.cases.find(c => c.id === i.caseId);
    if (!c) throw Error('Unexpected case');
    const next = { ...structuredClone(i), context: repairContext(c, i.context, extra) };
    for (const group of next.groups.groups) {
      const ctx = grouping.contextForReviewGroup(next.context, group);
      const request = dry.prepareReview('CODEX_PLAN', group.diff, next.rules[group.id].ownerRules, ctx,
        { verifyFindings: true, checkAdditionalFindings: false, keepPossibleFindings: true,
          reviewGuidance: next.rules[group.id].guidance, otherChanges: grouping.otherChangesForGroup(next.groups, group) }, 4096);
      const bundle = rendered(ctx, request.maxContextChars, group.diff);
      const checks = visibleChecks(c, bundle.sources);
      if (checks.some(check => !check.visible)) throw Error('Required connecting code omitted: ' + c.repository + '#' + c.number);
      visibility.push({ caseId: c.id, groupId: group.id, checks, promptBytes: Buffer.byteLength(request.systemPrompt + request.userPrompt),
        contextChanged: sha(next.context) !== sha(i.context), suppliedSources: bundle.sources.map(s => ({ path: s.path,
          side: s.side, startLine: s.startLine, endLine: s.startLine + s.content.split('\n').length - 1, sha256: sha(s.content) })) });
    }
    return next;
  });
  const plan = { schemaVersion: 1, workflow: 'PAIRED_CONTEXT_ONLY_DIAGNOSTIC_V1', preparedAt: new Date().toISOString(),
    baseline, baselinePlanSha256: sha(oldPlan), baselineInputsSha256: sha(oldInputs), backend: manifest,
    model: oldPlan.model, reasoningEffort: 'medium', maxSessions: 40, maxUsedPercent: 80,
    runnerSha256: sha(fs.readFileSync(__filename)), inputsSha256: sha(inputs), extraSourceSha256: sha(extra),
    contract: CONTRACT.map(n => ({ path: n, sha256: sha(fs.readFileSync(path.join(root, n))) })),
    reviewSettings: { verifyFindings: true, checkAdditionalFindings: false, keepPossibleFindings: true, nativeInvestigation: false },
    changes: 'Only supplied source context changes in four existing pairs; identical model, prompts, rules, diffs and grouping. Six other pairs unchanged. Head excerpts include unchanged caller code at exact original coordinates, through the legacy changedSource field. All findings still require changed-diff evidence.',
    planned: corpus.cases.map(c => ({ caseId: c.id, repository: c.repository, number: c.number, variant: c.variant })),
    assessment: 'Diagnostic reuse of already inspected cases, not an unseen holdout. Assess every returned candidate against source, separate exact expected consequences from valid related findings, retain failures and uncertain cases. A context-visibility check is not a new detection result. No reviewer change or improvement claim without a completed source-assessed run.' };
  fs.mkdirSync(out, { recursive: true });
  writeJson(file('inputs.private.json'), inputs); writeJson(file('extra-source.private.json'), extra);
  writeJson(file('visibility.json'), { schemaVersion: 1, modelCalls: 0, planSha256: sha(plan), reviews: visibility });
  writeJson(file('plan.private.json'), plan);
  console.log(JSON.stringify({ status: 'PREPARED_NOT_RUN', cases: inputs.length, changedContexts: visibility.filter(v => v.contextChanged).length,
    requiredSourceChecks: visibility.reduce((n, v) => n + v.checks.length, 0), planSha256: sha(plan) }));
}

async function live({ out, codex }) {
  out = path.resolve(out); const file = n => path.join(out, n), plan = read(file('plan.private.json'));
  if (fs.existsSync(file('run.private.json'))) throw Error('Existing attempts must not be repeated');
  const inputs = read(file('inputs.private.json')), { backend, manifest } = backendAt(path.join(plan.baseline, 'backend'));
  if (plan.runnerSha256 !== sha(fs.readFileSync(__filename)) || plan.inputsSha256 !== sha(inputs)
    || plan.extraSourceSha256 !== sha(read(file('extra-source.private.json'))) || sha(manifest) !== sha(plan.backend)) throw Error('Frozen follow-up changed');
  for (const c of plan.contract) if (c.sha256 !== sha(fs.readFileSync(path.join(root, c.path)))) throw Error('Frozen transport changed');
  const allowance = await readPlanLimitsWithRetry(codex);
  writeJson(file('allowance.private.json'), allowance);
  if (!allowance.primary || !allowance.secondary) throw client.failure('CODEX_PLAN_LIMIT_UNCONFIRMED');
  if (allowance.exhausted || [allowance.primary, allowance.secondary].some(w => w.usedPercent >= plan.maxUsedPercent)) {
    writeJson(file('execution-status.json'), { status: 'NOT_STARTED_ALLOWANCE_BUFFER', modelCalls: 0,
      checkedAt: new Date().toISOString(), planSha256: sha(plan), plannedReviews: inputs.length,
      note: 'At least one subscription window reached the preset 80 percent stop threshold. No model request was started; no API fallback.' });
    console.log(JSON.stringify({ status: 'NOT_STARTED_ALLOWANCE_BUFFER', modelCalls: 0, plannedReviews: inputs.length })); return;
  }
  const auth = await client.preflight(codex);
  const run = { schemaVersion: 1, planSha256: sha(plan), auth, status: 'RUNNING', startedAt: new Date().toISOString(), results: [] };
  const save = () => writeJson(file('run.private.json'), run); save();
  const sessionDir = file('sessions'); fs.mkdirSync(sessionDir);
  const provider = createCodexPlanProvider({ backend, binary: codex, model: plan.model, out: sessionDir,
    maxSessions: plan.maxSessions, maxUsedPercent: plan.maxUsedPercent, reviewPipeline: true,
    onProgress: e => console.log(JSON.stringify({ event: e.event, session: e.session, status: e.status })) });
  const grouping = backend('services/review-groups.js');
  for (const input of inputs) {
    if (run.stopReason) break;
    const result = { caseId: input.caseId, status: 'STARTED', groups: [], confirmed: [], possible: [], usage: [] };
    run.results.push(result); save(); const started = performance.now();
    for (const group of input.groups.groups) {
      const g = { id: group.id, status: 'STARTED', confirmed: [], possible: [] }; result.groups.push(g); save();
      try {
        g.confirmed = await provider.analyzeCode(group.diff, input.rules[group.id].ownerRules,
          grouping.contextForReviewGroup(input.context, group), { ...plan.reviewSettings, signal: AbortSignal.timeout(250000),
            reviewGuidance: input.rules[group.id].guidance, otherChanges: grouping.otherChangesForGroup(input.groups, group),
            onUsage: u => { result.usage.push(u); save(); }, onPossibleFindings: f => { g.possible = f; save(); },
            onFindingVerification: r => { g.verification = r; save(); },
            checkpoint: async (step, operation) => { const raw = await operation(); writeJson(file(`${input.caseId}-${result.groups.length}-${step}.private.json`), raw); return raw; } });
        g.status = 'COMPLETE';
      } catch (e) {
        g.status = 'FAILED'; g.reason = e.reason ?? 'REVIEW_VALIDATION_FAILED'; g.validationCode = e.validationCode ?? null;
        if (g.reason.startsWith('CODEX_') || g.reason === 'ai-request-unconfirmed') run.stopReason = g.reason;
      }
      result.confirmed.push(...g.confirmed); result.possible.push(...g.possible); save(); if (run.stopReason) break;
    }
    result.durationMs = performance.now() - started;
    result.status = result.groups.length === input.groups.groups.length && result.groups.every(g => g.status === 'COMPLETE') ? 'COMPLETE' : 'FAILED';
    save(); console.log(JSON.stringify({ event: 'review-finished', attempted: run.results.length, caseId: input.caseId,
      status: result.status, confirmed: result.confirmed.length, possible: result.possible.length }));
  }
  run.finishedAt = new Date().toISOString(); run.status = !run.stopReason && run.results.length === inputs.length
    && run.results.every(r => r.status === 'COMPLETE') ? 'COMPLETE' : 'PARTIAL'; save();
  writeJson(file('execution-status.json'), { status: run.status, planSha256: sha(plan),
    attemptedReviews: run.results.length, completedReviews: run.results.filter(r => r.status === 'COMPLETE').length,
    plannedReviews: inputs.length, stopReason: run.stopReason ?? null, assessmentPending: true });
  console.log(JSON.stringify({ event: 'finished', status: run.status, attempted: run.results.length }));
}

if (require.main === module) {
  const mode = process.argv[2];
  Promise.resolve().then(() => {
    const opts = cliArgs(process.argv.slice(3), ['baseline', 'out', 'extra', 'codex']);
    if (!opts.out || !['prepare', 'live'].includes(mode)) throw Error('Use prepare --baseline DIR --extra FILE --out DIR, or live --out DIR --codex BINARY');
    if (mode === 'prepare') {
      if (!opts.baseline || !opts.extra) throw Error('Preparation requires pinned baseline and extra source');
      return prepare(opts);
    }
    return live({ ...opts, codex: opts.codex ?? (process.platform === 'win32' ? 'codex.exe' : 'codex') });
  }).catch(e => { console.error(e.reason ?? e.message); process.exitCode = 1; });
}
module.exports = { REPAIRS, repairContext, visibleChecks };
