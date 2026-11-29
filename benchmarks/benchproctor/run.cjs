'use strict';
// Single-pass BenchProctor pilot through the signed-in Claude Code CLI (no API key).
// Reviews each chosen case as a new-file diff. Never executes benchmark code: files are only read.
//
//   node benchmarks/benchproctor/run.cjs --csv <expectedresults.csv> --testcode <dir> \
//        --out <new-dir> [--limit 20] [--seed text]
//
// Picks a balanced, seeded sample (half vulnerable, half safe), checkpoints each case to
// <out>/results.jsonl, and refuses to overwrite an existing run. Resume with --resume.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..', '..');

function parseCsv(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(l => {
    const [name, category, vulnerable, cwe] = l.split(',');
    return { name: name.trim(), category: category.trim(), vulnerable: vulnerable.trim().toLowerCase() === 'true', cwe: Number(cwe) };
  });
}

function fileFor(testcode, name) {
  const num = (/^BenchmarkTest(\d+)$/.exec(name) || [])[1];
  const names = fs.readdirSync(testcode);
  const hit = names.find(n => { const stem = n.replace(/\.[^.]+$/, ''); return stem === name || (num && stem.toLowerCase() === `benchmark_test_${num}`); });
  if (!hit) throw new Error(`No test file for ${name}`);
  return hit;
}

function seededOrder(items, seed) {
  const key = x => crypto.createHash('sha256').update(seed + ':' + x.name).digest('hex');
  return [...items].sort((a, b) => key(a).localeCompare(key(b)));
}

function sample(cases, limit, seed) {
  const half = Math.ceil(limit / 2);
  const v = seededOrder(cases.filter(c => c.vulnerable), seed).slice(0, half);
  const s = seededOrder(cases.filter(c => !c.vulnerable), seed).slice(0, limit - v.length);
  return seededOrder([...v, ...s], seed + ':run');
}

function newFileDiff(relPath, text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  return [`diff --git a/${relPath} b/${relPath}`, 'new file mode 100644', '--- /dev/null', `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`, ...lines.map(l => '+' + l)].join('\n') + '\n';
}

function arg(name, fallback) { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : fallback; }

async function main() {
  const csv = arg('csv'), testcode = arg('testcode'), out = arg('out');
  const limit = Number(arg('limit', '20')), seed = arg('seed', 'benchproctor-pilot-1');
  const resume = process.argv.includes('--resume');
  if (!csv || !testcode || !out) throw new Error('Need --csv, --testcode and --out');
  if (fs.existsSync(out) && !resume) throw new Error('Output folder exists; pass a new --out or --resume');
  fs.mkdirSync(out, { recursive: true });

  const backend = f => require(path.join(root, 'apps/backend/dist', f));
  const { BaseAiProvider } = backend('services/ai/providers/base.provider.js');
  const model = process.env.CLAUDE_CODE_MODEL || 'claude-sonnet-5-5';
  const provider = require('../claude-code-provider.cjs').claudeCodeProvider(BaseAiProvider, { model });

  const chosen = sample(parseCsv(csv), limit, seed);
  const resultsFile = path.join(out, 'results.jsonl');
  const done = new Set(fs.existsSync(resultsFile)
    ? fs.readFileSync(resultsFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).name) : []);
  fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify({ provider: 'CLAUDE_CODE', model, mode: 'single-pass',
    csv: path.basename(csv), limit, seed, planned: chosen.map(c => c.name), startedAt: new Date().toISOString() }, null, 2));

  for (const c of chosen) {
    if (done.has(c.name)) continue;
    const file = fileFor(testcode, c.name);
    const rel = 'testcode/' + file;
    const diff = newFileDiff(rel, fs.readFileSync(path.join(testcode, file), 'utf8'));
    const rec = { name: c.name, file: rel, status: 'ok', findings: [] };
    const t0 = Date.now();
    try {
      const found = await provider.analyzeCode(diff, [], undefined, { signal: AbortSignal.timeout(280000) });
      rec.findings = (found || []).map(f => ({ filePath: rel, lineNumber: f.lineNumber, agentType: f.agentType, priority: f.priority, issue: f.issue }));
    } catch (error) { rec.status = 'error'; rec.error = String(error && error.message || error).slice(0, 200); }
    rec.ms = Date.now() - t0;
    fs.appendFileSync(resultsFile, JSON.stringify(rec) + '\n');
    console.log(`${c.name}: ${rec.status}, ${rec.findings.length} finding(s), ${rec.ms}ms`);
    if (rec.status === 'error') { console.log('Stopping after first error: ' + rec.error); break; }
  }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { sample, newFileDiff, parseCsv };
