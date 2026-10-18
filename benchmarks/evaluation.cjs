// Offline recovery and blinded adjudication. Never loads credentials or calls AI.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { corpusHash, sha, labelTemplate } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const { writeJson } = require('./artifact-store.cjs');

function recover(corpus, sources, plannedCases) {
  const cases = new Map(corpus.cases.map(item => [item.id, item]));
  if (!Array.isArray(plannedCases) || !plannedCases.length || new Set(plannedCases).size !== plannedCases.length ||
      plannedCases.some(id => !cases.has(id))) throw new Error('Expected unique known planned cases');
  const seenRuns = new Map();
  const accepted = [];
  let reference;
  for (const source of sources) {
    const run = source.run;
    if (run.mode !== 'live') continue;
    if (seenRuns.has(run.id)) {
      if (seenRuns.get(run.id) !== sha(run)) throw new Error('Conflicting copies of a source run');
      continue;
    }
    seenRuns.set(run.id, sha(run));
    if (run.corpusSha256 !== corpusHash(corpus)) throw new Error('Source corpus mismatch');
    if (!Number.isFinite(Date.parse(run.startedAt)) || !Number.isFinite(Date.parse(run.finishedAt)))
      throw new Error('Source timestamps are required');
    reference ??= run;
    for (const field of ['provider', 'adapter', 'implementationSha256', 'lockfileSha256', 'timingScope', 'runtime']) {
      if (run[field] !== reference[field]) throw new Error(`Mixed source cohort: ${field}`);
    }
    if (!run.implementationSha256 || sha(run.config) !== sha(reference.config)) throw new Error('Mixed or missing source configuration');
    for (const result of run.results) {
      const item = cases.get(result.caseId);
      if (!item || !plannedCases.includes(item.id) || result.repetition !== 1 ||
          result.inputSha256 !== sha(inputFor(item))) throw new Error('Source result does not match frozen planned input');
      if (!['ok', 'error', 'timeout', 'degraded'].includes(result.status)) throw new Error('Unknown source status');
      accepted.push({ source: source.file, runId: run.id, sourceSha256: sha(run), startedAt: run.startedAt,
        finishedAt: run.finishedAt, result: structuredClone(result) });
    }
  }
  if (!accepted.length) throw new Error('No matching live attempts');
  accepted.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.runId.localeCompare(b.runId));
  const first = new Map();
  for (const attempt of accepted) if (!first.has(attempt.result.caseId)) first.set(attempt.result.caseId, attempt);
  const run = {
    schemaVersion: 1, id: crypto.randomUUID(), mode: 'live',
    startedAt: accepted[0].startedAt, finishedAt: accepted.map(a => a.finishedAt).sort().at(-1),
    reconstructedAt: new Date().toISOString(), corpusSha256: reference.corpusSha256,
    provider: reference.provider, adapter: reference.adapter,
    implementationSha256: reference.implementationSha256, lockfileSha256: reference.lockfileSha256,
    gitCommit: reference.gitCommit, runtime: reference.runtime, timingScope: reference.timingScope,
    config: reference.config, pricing: reference.pricing, repetitions: 1, seed: 'recovered-original-plan',
    scope: 'Recovered first attempts from the original saved plan. Later attempts are retained separately and never replace first-attempt failures. ' + reference.scope,
    plannedCases, results: plannedCases.filter(id => first.has(id)).map(id => first.get(id).result),
    sources: accepted.map(({ result, ...receipt }) => ({ ...receipt, caseId: result.caseId, status: result.status,
      selectedFirstAttempt: first.get(result.caseId).runId === receipt.runId })),
  };
  return { run, attempts: accepted, labels: labelTemplate(run, corpus) };
}

function blindedPacket(corpus, run) {
  if (run.corpusSha256 !== corpusHash(corpus)) throw new Error('Packet corpus mismatch');
  const cases = new Map(corpus.cases.map(item => [item.id, item]));
  const mapping = [];
  const records = run.results.map(result => {
    const item = cases.get(result.caseId);
    if (!item || result.inputSha256 !== sha(inputFor(item))) throw new Error('Packet input mismatch');
    const blindId = sha([run.id, result.caseId, result.repetition]).slice(0, 16);
    mapping.push({ blindId, caseId: item.id, repetition: result.repetition, expectedBugs: item.expectedBugs,
      provenance: item.provenance, status: result.status });
    return { blindId, contract: item.contract, diff: item.diff, files: item.files, context: item.context,
      findings: result.findings.map(f => ({ filePath: f.filePath, lineNumber: f.lineNumber,
        issue: f.issue, suggestion: f.suggestion, priority: f.priority, agentType: f.agentType })),
      decision: { findings: [], independentlyFoundDefects: [], notes: '' } };
  }).sort((a, b) => a.blindId.localeCompare(b.blindId));
  return { packet: { schemaVersion: 1, reviewer: null,
    instructions: 'Review the before/after code and contract first. Judge each finding by concrete trigger, changed cause, consequence, and safe remediation. Record independent defects, including when no finding was supplied. Tool identity, target answers and prior decisions are withheld. Do not inspect the private mapping until this pass is saved. This packet alone is not evidence that independent review occurred.',
    records }, mapping: { runId: run.id, corpusSha256: run.corpusSha256, records: mapping } };
}

function packetMarkdown(packet) {
  const code = (value, language = '') => {
    const longest = Math.max(2, ...(value.match(/`+/g) || []).map(s => s.length));
    const fence = '`'.repeat(longest + 1);
    return `${fence}${language}\n${value}\n${fence}`;
  };
  return '# Independent review packet\n\n' + packet.instructions +
    '\n\nFor each finding, record its one-based number, `valid`, `unsupported`, `duplicate`, `optional`, or `uncertain`, and a concrete rationale. Record any defects the reviewer missed separately. ' +
    'Use the blind ID when sending decisions back. Do not consult published results or the private mapping until your decisions are saved.\n\n' +
    packet.records.map(record => `## Case ${record.blindId}\n\nContract:\n\n${code(record.contract)}\n\nDiff:\n\n${code(record.diff, 'diff')}\n\n` +
      `<details><summary>Full before/after source and related context</summary>\n\n` +
      record.files.map(f => `Before (${f.path}):\n\n${code(f.before)}\n\nAfter (${f.path}):\n\n${code(f.after)}`).join('\n\n') +
      '\n\n' + record.context.map(f => `Context (${f.path}):\n\n${code(f.content)}`).join('\n\n') + '\n\n</details>\n\n' +
      (record.findings.length ? record.findings.map((f, i) => `Finding ${i + 1}:\n\n${code(f.issue)}\n\nProposed remedy:\n\n${code(f.suggestion)}\n\nDecision: pending\n\nRationale: pending`).join('\n\n') : 'No finding was supplied. Check for missed defects.') +
      '\n\nIndependent defects / notes: pending\n').join('\n');
}

function readRuns(directory) {
  const rows = [];
  function visit(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name === 'run.json') rows.push({ file: path.relative(process.cwd(), file).replaceAll('\\', '/'),
        run: JSON.parse(fs.readFileSync(file, 'utf8')) });
    }
  }
  visit(path.resolve(directory));
  return rows;
}

function main() {
  const [mode, ...args] = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!/^--[a-z-]+$/.test(args[i]) || !args[i + 1]) throw new Error('Expected --option value pairs');
    options[args[i].slice(2)] = args[i + 1];
  }
  const corpus = JSON.parse(fs.readFileSync(options.corpus || path.join(__dirname, 'corpus.json'), 'utf8'));
  if (!options.out) throw new Error('--out is required');
  const output = path.resolve(options.out);
  if (fs.existsSync(output)) throw new Error('Choose a fresh output directory');
  if (mode === 'recover') {
    if (!options.source || !options.plan) throw new Error('Recovery needs --source and --plan');
    const plan = JSON.parse(fs.readFileSync(options.plan, 'utf8'));
    const result = recover(corpus, readRuns(options.source), plan.plannedCases);
    fs.mkdirSync(output, { recursive: true });
    for (const [name, value] of Object.entries(result)) writeJson(path.join(output, name + '.json'), value);
    console.log(JSON.stringify({ planned: result.run.plannedCases.length, attempted: result.run.results.length,
      retainedAttempts: result.attempts.length, failed: result.run.results.filter(r => r.status !== 'ok').length }));
  } else if (mode === 'packet') {
    const result = blindedPacket(corpus, JSON.parse(fs.readFileSync(options.run, 'utf8')));
    fs.mkdirSync(output, { recursive: true });
    writeJson(path.join(output, 'review.json'), result.packet);
    fs.writeFileSync(path.join(output, 'review.md'), packetMarkdown(result.packet));
    const licenses = [...new Set(corpus.cases.map(item => item.provenance?.licenseText).filter(Boolean))];
    if (licenses.length) fs.writeFileSync(path.join(output, 'THIRD-PARTY-NOTICES.txt'), licenses.join('\n\n---\n\n'));
    // The answers stay outside the packet directory that is shared with a reviewer.
    writeJson(output + '.private.json', result.mapping);
    console.log(`Prepared ${result.packet.records.length} blinded records; independent review remains pending.`);
  } else throw new Error('Expected recover or packet');
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { recover, blindedPacket, packetMarkdown };
