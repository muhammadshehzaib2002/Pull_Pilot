'use strict';
// Re-reviews selected cases from the frozen paired-context follow-up inputs with a commit-pinned
// reviewer snapshot through Claude Code. Same diffs, context, rules and review settings as that run;
// only the reviewer commit and the model differ. No answer-key hints, API fallback or automatic retries.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { read, sha, writeJson, cliArgs } = require('./pr-scale/common.cjs');
const { validateSnapshot } = require('./backend-snapshot.cjs');
const client = require('./aacr/claude-client.cjs');

const TASK_PROMPT = 'Review only the supplied change and context using the following PullPilot rules. No tools, file edits, commits, pushes, web access, or access to benchmark answers. Missing context is a limitation, not proof of a bug. Return the required JSON.\n\n';
const REVIEW_SCHEMA = path.join(__dirname, 'aacr/codex-output-schema.json');
const VERIFICATION_SCHEMA = path.join(__dirname, 'aacr/finding-verification-output-schema.json');
const SETTINGS = { verifyFindings: true, checkAdditionalFindings: false, keepPossibleFindings: true, nativeInvestigation: false };

/** Picks the requested cases from frozen inputs, failing closed on drift or unknown ids. */
function selectInputs(plan, inputs, caseIds) {
  if (plan.inputsSha256 !== sha(inputs)) throw Error('Frozen follow-up inputs changed');
  const picked = caseIds.map(id => inputs.find(i => i.caseId === id));
  if (!caseIds.length || picked.some(i => !i)) throw Error('Unknown case id');
  return picked;
}

async function live({ inputsDir, caseIds, backendDir, model, binary, out, launch = client.launch }) {
  const destination = path.resolve(out);
  if (fs.existsSync(destination)) throw Error('Use a fresh output directory; attempts are never repeated');
  const plan = read(path.join(inputsDir, 'plan.private.json'));
  const inputs = selectInputs(plan, read(path.join(inputsDir, 'inputs.private.json')), caseIds);
  const snapshot = validateSnapshot(backendDir), backend = name => require(path.join(snapshot.base, name));
  const auth = await client.preflight(binary);
  fs.mkdirSync(destination, { recursive: true });
  const run = { schemaVersion: 1, workflow: 'PAIRED_RECHECK_CLAUDE_CODE_V1', model, auth, reviewerCommit: snapshot.manifest.gitCommit,
    implementationSha256: snapshot.manifest.implementationSha256, followupPlanSha256: sha(plan), settings: SETTINGS,
    startedAt: new Date().toISOString(), results: [] };
  const save = () => writeJson(path.join(destination, 'run.private.json'), run); save();
  const grouping = backend('services/review-groups.js');
  const Base = backend('services/ai/providers/base.provider.js').BaseAiProvider;
  for (const input of inputs) {
    const result = { caseId: input.caseId, status: 'STARTED', groups: [], confirmed: [], possible: [], usage: [] };
    run.results.push(result); save(); const started = performance.now();
    for (const group of input.groups.groups) {
      const g = { id: group.id, status: 'STARTED', sessions: 0, confirmed: [], possible: [] }; result.groups.push(g); save();
      const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-recheck-')));
      try {
        const dispatch = async (prompt, schema) => {
          g.sessions++; save();
          const response = await launch(binary, client.execArgs({ model, schema }), { cwd: temp, input: prompt, timeoutMs: 240000 });
          let parsed; try { parsed = client.parseEvents(response, model); } catch (e) { result.usage.push(...(e.usage ?? [])); save(); throw e; }
          result.usage.push(...parsed.usage); save(); return parsed.raw;
        };
        const provider = new class extends Base {
          async completeJson(request) {
            return dispatch(TASK_PROMPT + request.systemPrompt + '\n\n' + request.userPrompt,
              request.completionKind === 'finding-verification' ? VERIFICATION_SCHEMA : REVIEW_SCHEMA);
          }
          async analyzeCode(diff, rules, ctx, options) {
            const request = this.prepareReview('CLAUDE', diff, rules, ctx, options);
            g.promptSha256 = sha(TASK_PROMPT + request.systemPrompt + '\n\n' + request.userPrompt);
            return this.verifiedReviewResponse('CLAUDE', await this.reviewDraft(request, options), diff, ctx, request, options);
          }
        }('');
        g.confirmed = await provider.analyzeCode(group.diff, input.rules[group.id].ownerRules,
          grouping.contextForReviewGroup(input.context, group), { ...SETTINGS,
            reviewGuidance: input.rules[group.id].guidance, otherChanges: grouping.otherChangesForGroup(input.groups, group),
            onPossibleFindings: f => { g.possible = f; save(); }, onFindingVerification: r => { g.verification = r; save(); } });
        g.status = 'COMPLETE';
      } catch (e) {
        g.status = 'FAILED'; g.reason = e.reason ?? 'REVIEW_VALIDATION_FAILED';
        if (g.reason.startsWith('CLAUDE_CODE_')) run.stopReason = g.reason;
      } finally { fs.rmSync(temp, { recursive: true, force: true }); }
      result.confirmed.push(...g.confirmed); result.possible.push(...g.possible); save();
      if (run.stopReason) break;
    }
    result.durationMs = Math.round(performance.now() - started);
    result.status = result.groups.length === input.groups.groups.length && result.groups.every(g => g.status === 'COMPLETE') ? 'COMPLETE' : 'FAILED';
    save(); console.log(JSON.stringify({ caseId: input.caseId, status: result.status, confirmed: result.confirmed.length, possible: result.possible.length }));
    if (run.stopReason) break;
  }
  run.finishedAt = new Date().toISOString(); save();
  const pick = f => ({ filePath: f.filePath, lineNumber: f.lineNumber, issue: f.issue });
  const summary = { schemaVersion: 1, workflow: run.workflow, model, reviewerCommit: run.reviewerCommit, followupPlanSha256: run.followupPlanSha256,
    stopReason: run.stopReason ?? null, results: run.results.map(r => ({ caseId: r.caseId, status: r.status, sessions: r.groups.reduce((n, g) => n + g.sessions, 0),
      inputTokens: r.usage.reduce((n, u) => n + u.inputTokens, 0), outputTokens: r.usage.reduce((n, u) => n + u.outputTokens, 0),
      actualModels: [...new Set(r.usage.flatMap(u => u.actualModels ?? []))], confirmed: r.confirmed.map(pick), possible: r.possible.map(pick),
      failures: r.groups.filter(g => g.status !== 'COMPLETE').map(g => g.reason) })) };
  writeJson(path.join(destination, 'summary.json'), summary);
  return summary;
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['inputs', 'cases', 'backend', 'model', 'claude', 'out']);
  Promise.resolve().then(() => {
    if (!o.inputs || !o.cases || !o.backend || !o.model || !o.out) throw Error('Require --inputs DIR --cases id,id --backend SNAPSHOT --model NAME --out DIR');
    return live({ inputsDir: path.resolve(o.inputs), caseIds: o.cases.split(','), backendDir: path.resolve(o.backend), model: o.model,
      binary: o.claude ?? client.findBinary(), out: o.out });
  }).then(s => console.log(JSON.stringify({ stopReason: s.stopReason, results: s.results.map(r => ({ caseId: r.caseId, status: r.status })) })))
    .catch(e => { console.error(e.reason ?? e.message); process.exitCode = 1; });
}
module.exports = { selectInputs, live };
