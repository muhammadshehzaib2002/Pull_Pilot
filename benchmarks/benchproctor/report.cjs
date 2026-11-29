'use strict';
// Builds a readable Markdown report from BenchProctor pilot results. Reads files only.
//
//   node benchmarks/benchproctor/report.cjs <out.md> <label>=<expectedresults.csv>=<results.jsonl> ...
const fs = require('node:fs');
const { parseCsv } = require('./run.cjs');

const esc = s => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : 'n/a');

function verdict(vulnerable, flagged) {
  if (vulnerable) return flagged ? ['PASS', 'Caught the bug'] : ['FAIL', 'Missed the bug'];
  return flagged ? ['FAIL', 'False alarm on safe code'] : ['PASS', 'Correctly stayed quiet'];
}

function evaluate(label, csv, results) {
  const key = new Map(parseCsv(csv).map(c => [c.name, c]));
  const rows = [];
  const t = { caught: 0, missed: 0, falseAlarm: 0, quiet: 0, errors: 0 };
  for (const line of fs.readFileSync(results, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line), c = key.get(r.name);
    if (!c) continue;
    if (r.status !== 'ok') { t.errors++; rows.push({ r, c, v: ['ERROR', r.error || 'review failed'] }); continue; }
    const flagged = r.findings.length > 0, v = verdict(c.vulnerable, flagged);
    if (c.vulnerable) t[flagged ? 'caught' : 'missed']++; else t[flagged ? 'falseAlarm' : 'quiet']++;
    rows.push({ r, c, v });
  }
  rows.sort((a, b) => a.r.name.localeCompare(b.r.name));
  return { label, t, rows };
}

function render(runs, generated) {
  const out = ['# BenchProctor pilot results', '',
    `Generated ${generated} from the recorded run files. Single-pass review through Claude Code, a balanced sample of each folder (half vulnerable, half safe, chosen by a fixed seed).`, '',
    '**How to read it.** PASS means Pull Pilot did the right thing: it flagged a vulnerable case, or stayed quiet on a safe one. FAIL means it missed a real bug, or raised an alarm on safe code. A case counts as flagged if Pull Pilot reported anything on its file, so a finding about a different problem still counts as flagged. Hand review of Flask is in the main report. Other folders are not hand-reviewed yet.', '',
    '## Summary', '', '| Folder | Bugs caught | Bugs missed | False alarms | Quiet on safe | Errors |', '|---|---|---|---|---|---|'];
  const sum = { caught: 0, missed: 0, falseAlarm: 0, quiet: 0, errors: 0 };
  for (const { label, t } of runs) {
    out.push(`| ${label} | ${t.caught} of ${t.caught + t.missed} (${pct(t.caught, t.caught + t.missed)}) | ${t.missed} | ${t.falseAlarm} of ${t.falseAlarm + t.quiet} (${pct(t.falseAlarm, t.falseAlarm + t.quiet)}) | ${t.quiet} | ${t.errors} |`);
    for (const k of Object.keys(sum)) sum[k] += t[k];
  }
  out.push(`| **All** | **${sum.caught} of ${sum.caught + sum.missed} (${pct(sum.caught, sum.caught + sum.missed)})** | ${sum.missed} | **${sum.falseAlarm} of ${sum.falseAlarm + sum.quiet} (${pct(sum.falseAlarm, sum.falseAlarm + sum.quiet)})** | ${sum.quiet} | ${sum.errors} |`, '');
  out.push('Samples are small (about 10 per side per folder), so one case moves a folder by 10 points. Treat these as a pilot, not a benchmark score, and not as full-cohort recall.', '');
  for (const { label, rows } of runs) {
    out.push(`## ${label}`, '', '| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |', '|---|---|---|---|---|---|');
    for (const { r, c, v } of rows) {
      const said = r.findings.length ? esc(r.findings[0].issue).slice(0, 110) : '(nothing reported)';
      out.push(`| ${r.name} | ${c.category} | ${c.vulnerable ? 'vulnerable' : 'safe'} | **${v[0]}** | ${v[1]} | ${said} |`);
    }
    out.push('');
  }
  return out.join('\n');
}

function main() {
  const [outFile, ...specs] = process.argv.slice(2);
  if (!outFile || !specs.length) { console.error('Usage: report.cjs <out.md> <label>=<csv>=<results.jsonl> ...'); return 2; }
  const runs = specs.map(s => { const [label, csv, results] = s.split('='); return evaluate(label, csv, results); });
  fs.writeFileSync(outFile, render(runs, new Date().toISOString().slice(0, 10)) + '\n');
  console.log(`Wrote ${outFile} (${runs.length} folders)`);
  return 0;
}

if (require.main === module) process.exitCode = main();
module.exports = { evaluate, render, verdict };
