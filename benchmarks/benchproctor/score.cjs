'use strict';
// Own small scorer for BenchProctor pilot results. Reads the answer-key CSV and results.jsonl;
// runs no benchmark code. Filename-only matching: a case is "flagged" if Pull Pilot reported
// any finding on its file. Cases that errored are counted separately, not as safe.
//
//   node benchmarks/benchproctor/score.cjs <expectedresults.csv> <results.jsonl>
const fs = require('node:fs');
const { parseCsv } = require('./run.cjs');

function score(cases, records) {
  const byName = new Map(cases.map(c => [c.name, c]));
  const cat = {};
  const total = { tp: 0, fn: 0, fp: 0, tn: 0, errors: 0 };
  for (const r of records) {
    const c = byName.get(r.name);
    if (!c) continue;
    const row = cat[c.category] ||= { tp: 0, fn: 0, fp: 0, tn: 0 };
    if (r.status !== 'ok') { total.errors++; continue; }
    const flagged = r.findings.length > 0;
    const key = c.vulnerable ? (flagged ? 'tp' : 'fn') : (flagged ? 'fp' : 'tn');
    row[key]++; total[key]++;
  }
  const rate = (a, b) => (a + b ? a / (a + b) : null);
  return { total, recall: rate(total.tp, total.fn), falseAlarmRate: rate(total.fp, total.tn), byCategory: cat };
}

function main() {
  const [csv, results] = process.argv.slice(2);
  if (!csv || !results) { console.error('Usage: score.cjs <expectedresults.csv> <results.jsonl>'); return 2; }
  const records = fs.readFileSync(results, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const s = score(parseCsv(csv), records);
  const pct = x => x === null ? 'n/a' : (100 * x).toFixed(1) + '%';
  console.log(JSON.stringify(s.total));
  console.log(`Recall (vulnerable cases flagged): ${pct(s.recall)}`);
  console.log(`False-alarm rate (safe cases flagged): ${pct(s.falseAlarmRate)}`);
  console.log('Small samples: treat these as a pilot, not a benchmark score.');
  return 0;
}

if (require.main === module) process.exitCode = main();
module.exports = { score };
