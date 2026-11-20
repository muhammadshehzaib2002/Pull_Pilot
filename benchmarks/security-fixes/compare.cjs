'use strict';
// Phase 1 of the security plan: Pull Pilot (fixed context, finding verification on, benchmarks/aacr/claude.cjs) and
// Alibaba OCR v1.13.3 (its Claude Code delegation mode, benchmarks/aacr/ocr-delegate-claude.cjs) review the same
// security-fix cases with the same Claude model. Batches alternate between the tools, and Claude usage is checked
// before each batch, so a stop leaves both tools with about the same cases done. Progress is kept in the committed
// state folder; run again to continue. Needs `npm run benchmark:ocr-compare -- setup` once (OCR and Claude Code).
//   node benchmarks/security-fixes/compare.cjs run   [--split tuning] [--batch 3] [--stop-at 0.90] [--tools pullpilot,ocr]
//   node benchmarks/security-fixes/compare.cjs score [--split tuning] [--against earlier-run.json]
//   --eval <folder> (both commands): state folder, default the Phase 1 folder
const fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { probe } = require('../aacr/claude-usage.cjs');
const { findClaude, MODEL, CLAUDE_VERSION } = require('../aacr/ocr-compare.cjs');

const root = path.resolve(__dirname, '../..');
const STORE = path.join(root, '.benchmark-datasets/security-fixes');
const SET = path.join(__dirname, 'security-fix-set.v1.json');
// --eval <folder> keeps a later run (for example after a reviewer change) apart from the Phase 1 results.
let EVAL, STATE, PP_STATE, OCR_STATE;
function useEval(dir) {
  EVAL = path.resolve(root, dir ?? 'benchmarks/evaluations/security-fixes-phase1-20261121'); STATE = path.join(EVAL, 'state');
  PP_STATE = path.join(STATE, 'pullpilot-claude-run.json'); OCR_STATE = path.join(STATE, 'ocr-claude-run.json');
}
const OCR_BIN = path.join(root, '.benchmark-runs/alibaba-tools/bin');
const log = m => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
const node = (args, opts = {}) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', ...opts });

/** Bug cases of one split, languages taken in turn (set order within a language), so a partial run stays balanced. */
function caseOrder(set, split) {
  const byLang = new Map();
  for (const p of set.prs.filter(p => p.split === split)) byLang.set(p.language, [...(byLang.get(p.language) ?? []), p.caseId]);
  const langs = [...byLang.keys()].sort(), out = [];
  for (let i = 0; out.length < [...byLang.values()].flat().length; i++) for (const l of langs) if (byLang.get(l)[i]) out.push(byLang.get(l)[i]);
  return out;
}

const results = file => fs.existsSync(file) ? read(file).results : [];

function pullPilotBatch(claude, order, size) {
  const planned = fs.existsSync(PP_STATE) ? read(PP_STATE).planned.length : 0;
  const ids = order.slice(0, Math.min(order.length, planned + size)), out = path.join(root, '.benchmark-runs/secfix', `pp-${Date.now()}`);
  fs.mkdirSync(out, { recursive: true }); writeJson(path.join(out, 'cases.json'), ids);
  log(`Pull Pilot: cases up to ${ids.length} of ${order.length}`);
  node(['benchmarks/aacr/claude.cjs', '--store', STORE, '--mode', 'live', '--model', MODEL, '--cases', path.join(out, 'cases.json'),
    '--max-cases', String(ids.length), '--max-sessions', '1000', '--claude', claude, '--verify-findings', 'true', '--out', out,
    ...(fs.existsSync(PP_STATE) ? ['--continue-from', PP_STATE] : [])], { stdio: ['ignore', 'ignore', 'inherit'] });
  const file = path.join(out, 'claude-run.json');
  if (!fs.existsSync(file)) throw Error('Pull Pilot batch produced no run file; see the error above');
  const run = read(file);
  if (run.results.some(r => r.status === 'STARTED')) throw Error(`Pull Pilot batch was interrupted; kept the previous state. Partial folder: ${out}`);
  fs.mkdirSync(STATE, { recursive: true }); fs.copyFileSync(file, PP_STATE);
  return { limit: /PLAN_LIMIT/.test(run.stopReason ?? ''), done: ids.length >= order.length && !run.results.some(r => r.status === 'PENDING') };
}

function ocrBatch(claude, order, size) {
  const lockFile = path.join(STATE, 'ocr-lock.json'), lock = read(path.join(STORE, 'lock.json'));
  // The OCR runner reviews the first --max-cases of its lock, so it gets a lock holding this run's cases in run order.
  writeJson(lockFile, { ...lock, cases: order.map(id => lock.cases.find(c => c.id === id)), subsetOf: lock.datasetSha256 });
  const target = Math.min(order.length, results(OCR_STATE).length + size);
  log(`Alibaba OCR: cases up to ${target} of ${order.length}`);
  node(['benchmarks/aacr/ocr-delegate-claude.cjs', '--lock', lockFile, '--max-cases', String(target), '--model', MODEL, '--claude', claude,
    '--ocr-bin', OCR_BIN, '--out', STATE, '--store', STORE, '--prepared-store', STORE, '--work', path.join(root, '.benchmark-runs', 'w')]);
  const run = read(OCR_STATE);
  return { limit: run.stopReason === 'CLAUDE_CODE_PLAN_LIMIT', done: run.results.length >= order.length };
}

async function runAll(o) {
  const claude = findClaude(o.claude);
  if (!claude) throw Error(`Claude Code ${CLAUDE_VERSION} not found; run npm run benchmark:ocr-compare -- setup`);
  const order = caseOrder(read(SET), o.split ?? 'tuning'), size = Number(o.batch ?? 3), stopAt = Number(o['stop-at'] ?? 0.9);
  const tools = (o.tools ?? 'pullpilot,ocr').split(',');
  fs.mkdirSync(STATE, { recursive: true }); writeJson(path.join(STATE, 'cases.json'), order);
  const done = { pullpilot: !tools.includes('pullpilot'), ocr: !tools.includes('ocr') };
  while (!done.pullpilot || !done.ocr) {
    const u = probe(claude);
    if (u.error) throw Error(`Usage check failed: ${u.error}`);
    log(`Claude usage: 5-hour ${Math.round(u.fiveHour * 100)}%, week ${Math.round(u.week * 100)}%`);
    if (u.week >= stopAt) { log(`Weekly usage reached ${Math.round(stopAt * 100)}%; stopping. Run again after ${u.weekResetsAt}.`); return; }
    if (u.fiveHour >= stopAt) {
      const wait = Math.max(60000, Date.parse(u.resetsAt) - Date.now() + 120000);
      log(`5-hour usage reached ${Math.round(stopAt * 100)}%; waiting until ${new Date(Date.now() + wait).toLocaleTimeString()}`);
      await new Promise(r => setTimeout(r, wait)); continue;
    }
    for (const [tool, batch] of [['pullpilot', pullPilotBatch], ['ocr', ocrBatch]]) {
      if (done[tool]) continue;
      const r = batch(claude, order, size);
      done[tool] = r.done;
      if (r.limit) { log(`${tool} hit the Claude usage limit; run again later`); return; }
    }
  }
  log('Both tools finished every case.');
}

function score(o) {
  const order = new Set(read(path.join(STATE, 'cases.json')));
  const set = read(SET), sub = { ...set, prs: set.prs.filter(p => order.has(p.caseId)), controls: [] };
  const file = path.join(EVAL, 'score.json');
  writeJson(path.join(STATE, 'scored-set.json'), sub);
  node(['benchmarks/aacr/security-score.cjs', '--set', path.join(STATE, 'scored-set.json'), '--dataset', path.join(STORE, 'dataset.json'),
    '--runs', [['pullpilot', PP_STATE], ['ocr', OCR_STATE], ...(o.against ? [['before', path.resolve(root, o.against)]] : [])]
      .filter(([, file]) => fs.existsSync(file)).map(([n, file]) => `${n}=${file}`).join(','), '--common', 'true', '--out', file, ...(o.split ? ['--split', o.split] : [])]);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2), o = cliArgs(rest, ['split', 'batch', 'stop-at', 'tools', 'claude', 'eval', 'against']);
  useEval(o.eval);
  if (command === 'run') return runAll(o);
  if (command === 'score') return score(o);
  throw Error('Use: compare.cjs run | score');
}
if (require.main === module) main().catch(e => { console.error(`Stopped: ${e.message}`); process.exitCode = 1; });
module.exports = { caseOrder };
