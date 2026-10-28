'use strict';
// Continue only judgments stopped BEFORE inference; preserve the stopped parent.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const { read, sha, writeJson, getObject, cliArgs } = require('../pr-scale/common.cjs');
const { validateSnapshot } = require('../backend-snapshot.cjs');
const { runPilot, judgeInput, validateJudgment, reportPilot, markdown } = require('./recall-pilot.cjs');
const client = require('./codex-client.cjs');
const { readPlanLimitsWithRetry } = require('./codex-limits.cjs');

async function main() {
  const opts = cliArgs(process.argv.slice(2), ['out', 'store', 'codex', 'report-out']);
  const out = path.resolve(opts.out), store = path.resolve(opts.store ?? '.benchmark-datasets/aacr');
  const binary = opts.codex ?? 'codex.exe', target = path.join(out, 'continued-run.private.json');
  if (fs.existsSync(target)) throw Error('Never replay a started continuation');
  // The original runner validates all frozen inputs before refusing a started run.
  await assert.rejects(runPilot({ out, store, binary, preflight: async () => { throw Error('Unexpected authentication'); } }),
    /^Error: Started runs are never automatically replayed$/);
  const plan = read(path.join(out, 'plan.private.json')), parent = read(path.join(out, 'run.private.json'));
  if (parent.stopReason !== 'CODEX_PLAN_LIMIT_UNCONFIRMED' || parent.results.length !== plan.trials.length
    || parent.results.some(t => t.status === 'STARTED') || parent.sessions.some(s => s.status !== 'COMPLETE')) throw Error('Parent is not an undispatched allowance stop');
  const pending = plan.selected.filter(row => !parent.judgments.some(j => j.caseId === row.caseId && j.status === 'COMPLETE'));
  if (pending.some(row => parent.sessions.some(s => s.phase === 'JUDGE' && s.caseId === row.caseId))) throw Error('A pending judgment already dispatched inference; do not replay');
  const auth = await client.preflight(binary); assert.deepEqual(auth, parent.auth);
  const run = structuredClone(parent);
  run.continuation = { parentRunSha256: sha(parent), priorReviewResultsSha256: sha(parent.results), scriptSha256: sha(fs.readFileSync(__filename)),
    reason: 'Read-only allowance check recovered. Only judgments with no prior model dispatch are continued; no review reruns.',
    undispatchedStopReceipts: parent.judgments.filter(j => j.status !== 'COMPLETE') };
  run.judgments = run.judgments.filter(j => j.status === 'COMPLETE'); run.status = 'RUNNING'; delete run.stopReason;
  const save = () => writeJson(target, run); save();
  const snapshot = validateSnapshot(path.join(out, 'candidate-backend'));
  assert.equal(sha(snapshot.manifest), sha(plan.versions.candidate));
  const splitDiff = require(path.join(snapshot.base, 'services/diff-filter.service.js')).DiffFilterService.splitDiffByFile;
  const dataset = read(path.join(store, 'dataset.json'));
  const literal = /const JUDGE = `([\s\S]*?)`;/.exec(fs.readFileSync(path.join(__dirname, 'recall-pilot.cjs'), 'utf8'))?.[1];
  if (!literal || literal.includes('${') || /\\(?!n)/.test(literal)) throw Error('Unrecognized frozen judge instruction literal');
  const instruction = literal.replace(/\\n/g, '\n');
  // Verify the extracted instruction against an actually dispatched parent prompt.
  const first = plan.selected[0], source = getObject(store, first.snapshotSha256);
  const original = judgeInput(source, dataset.instances.find(i => i.id === first.caseId).referenceComments,
    parent.results.filter(t => t.caseId === first.caseId), splitDiff).input;
  assert.equal(sha(instruction + JSON.stringify(original)), parent.sessions.find(s => s.phase === 'JUDGE' && s.caseId === first.caseId).promptSha256);
  for (const row of pending) {
    let temp;
    const receipt = { caseId: row.caseId, status: 'STARTED', usage: [] };
    run.judgments.push(receipt); save();
    try {
      if (run.sessions.length >= plan.maxSessions) throw client.failure('CODEX_SESSION_BUDGET');
      const allowance = await readPlanLimitsWithRetry(binary);
      if (!allowance.primary || !allowance.secondary) throw client.failure('CODEX_PLAN_LIMIT_UNCONFIRMED');
      if (allowance.exhausted || [allowance.primary, allowance.secondary].some(w => w.usedPercent >= plan.maxUsedPercent)) throw client.failure('CODEX_ALLOWANCE_BUFFER');
      const refs = dataset.instances.find(i => i.id === row.caseId).referenceComments; assert.equal(sha(refs), row.referenceSha256);
      const { input, evidence, claims } = judgeInput(getObject(store, row.snapshotSha256), refs, run.results.filter(t => t.caseId === row.caseId), splitDiff);
      const prompt = instruction + JSON.stringify(input); if (Buffer.byteLength(prompt) > 280000) throw Error('Judge prompt too large');
      Object.assign(receipt, { inputSha256: sha(input), claims: claims.map(({ finding, ...c }) => c), responseFile: `continued-judge-${run.judgments.length}.private.json` });
      temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-recall-continue-')));
      const args = client.execArgs({ model: plan.model, schema: path.join(__dirname, 'recall-judge-schema.json') });
      args.splice(args.length - 1, 0, '-c', 'model_reasoning_effort="medium"');
      const session = { phase: 'JUDGE', caseId: row.caseId, number: run.sessions.length + 1, status: 'STARTED', allowance,
        promptSha256: sha(prompt), promptBytes: Buffer.byteLength(prompt), startedAt: new Date().toISOString() };
      run.sessions.push(session); save();
      console.log(JSON.stringify({ event: 'continued-judge-started', number: session.number, caseId: row.caseId }));
      const started = performance.now();
      let parsed;
      try { const response = await client.launch(binary, args, { cwd: temp, input: prompt, timeoutMs: 180000 });
        parsed = client.parseEvents(response, plan.model); session.status = 'COMPLETE'; session.usage = parsed.usage;
      } catch (e) { session.status = e.usage?.length ? 'ERROR' : 'UNCONFIRMED'; session.usage = e.usage ?? []; session.reason = e.reason; throw e; }
      finally { session.durationMs = performance.now() - started; session.finishedAt = new Date().toISOString(); save(); }
      receipt.usage = parsed.usage; writeJson(path.join(out, receipt.responseFile), parsed.raw);
      Object.assign(receipt, validateJudgment(parsed.raw, input, evidence)); receipt.status = 'COMPLETE';
    } catch (e) { receipt.status = 'FAILED'; receipt.reason = e.reason ?? 'JUDGMENT_VALIDATION_FAILED'; run.stopReason = receipt.reason; }
    finally { if (temp) { assert.equal(path.dirname(temp), fs.realpathSync(os.tmpdir())); assert.ok(path.basename(temp).startsWith('pullpilot-recall-continue-')); fs.rmSync(temp, { recursive: true, force: true }); } save(); }
    console.log(JSON.stringify({ event: 'continued-judge-finished', caseId: row.caseId, status: receipt.status, reason: receipt.reason ?? null }));
    if (run.stopReason) break;
  }
  assert.equal(sha(run.results), run.continuation.priorReviewResultsSha256);
  run.status = run.results.every(t => t.status === 'COMPLETE') && run.judgments.length === plan.selected.length && run.judgments.every(j => j.status === 'COMPLETE') ? 'FINISHED' : 'PARTIAL';
  run.finishedAt = new Date().toISOString(); save();
  const report = reportPilot(plan, run, dataset);
  report.continuation = { ...run.continuation, undispatchedStopReceipts: undefined };
  const destination = path.resolve(opts['report-out'] ?? path.join(out, 'continued-public')); fs.mkdirSync(destination, { recursive: true });
  writeJson(path.join(destination, 'report.json'), report); fs.writeFileSync(path.join(destination, 'README.md'), markdown(report));
  console.log(JSON.stringify({ status: run.status, judged: run.judgments.filter(j => j.status === 'COMPLETE').length, sessions: run.sessions.length, stopReason: run.stopReason ?? null }));
}
if (require.main === module) main().catch(e => { console.error(e.reason ?? e.message); process.exitCode = 1; });
