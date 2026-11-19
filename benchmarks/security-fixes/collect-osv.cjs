'use strict';
// Stage A of the security-fix set: reads a directory of OSV advisory records (one JSON file each) and keeps
// those that name exactly one public GitHub fix commit. No model calls; the records are treated as data.
// Usage: node benchmarks/security-fixes/collect-osv.cjs --dir <unzipped OSV dir> --ecosystem npm --since 2026-01-01 --out candidates.jsonl
//   Appends one JSON line per kept advisory; prints how many records were read and why the rest were dropped.
const fs = require('node:fs');
const path = require('node:path');

const COMMIT = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull\/\d+\/)?commits?\/([0-9a-f]{40})(?:[/?#].*)?$/i;
const SHA = /^[0-9a-f]{40}$/;
const GITHUB_REPO = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i;

/** Distinct GitHub fix commits named by an OSV record, from FIX references and GIT ranges. */
function fixCommits(record) {
  const out = new Map();
  const add = (repo, sha) => { const key = `${repo.toLowerCase()}@${sha.toLowerCase()}`; if (!out.has(key)) out.set(key, { repo, sha: sha.toLowerCase() }); };
  for (const ref of record.references ?? []) {
    if (ref.type !== 'FIX' && ref.type !== 'WEB') continue;
    const m = COMMIT.exec(ref.url ?? '');
    if (m && (ref.type === 'FIX' || /\/commit\//.test(ref.url))) add(m[1], m[2]);
  }
  for (const affected of record.affected ?? []) for (const range of affected.ranges ?? []) {
    if (range.type !== 'GIT') continue;
    const repo = GITHUB_REPO.exec(range.repo ?? '');
    if (!repo) continue;
    for (const event of range.events ?? []) if (SHA.test(event.fixed ?? '')) add(repo[1], event.fixed);
  }
  return [...out.values()];
}

function candidate(record, ecosystem, since) {
  if (record.withdrawn) return { drop: 'withdrawn' };
  const published = record.published ?? record.modified;
  if (!published || published < since) return { drop: 'before-window' };
  const reviewed = record.database_specific?.github_reviewed;
  if (record.id.startsWith('GHSA-') && reviewed === false) return { drop: 'unreviewed' };
  if (!record.id.startsWith('GHSA-') && ecosystem !== 'GIT') return { drop: 'not-advisory' };
  const fixes = fixCommits(record);
  if (fixes.length === 0) return { drop: 'no-github-fix-commit' };
  if (fixes.length > 1) return { drop: 'several-fix-commits' };
  const cwes = record.database_specific?.cwe_ids ?? [];
  const severity = record.database_specific?.severity ?? (record.severity ?? []).map(s => s.score).join(' ') ?? null;
  return { keep: { id: record.id, aliases: record.aliases ?? [], ecosystem, published, repo: fixes[0].repo, fixSha: fixes[0].sha,
    packages: [...new Set((record.affected ?? []).map(a => a.package?.name).filter(Boolean))].slice(0, 5), cwes, severity: severity || null,
    summary: String(record.summary ?? record.details ?? '').replace(/\s+/g, ' ').slice(0, 300) } };
}

function collect({ dir, ecosystem, since }) {
  const kept = [], dropped = {};
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    let record;
    try { record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { dropped.unreadable = (dropped.unreadable ?? 0) + 1; continue; }
    const r = candidate(record, ecosystem, since);
    if (r.keep) kept.push(r.keep); else dropped[r.drop] = (dropped[r.drop] ?? 0) + 1;
  }
  return { kept, dropped };
}

if (require.main === module) {
  const { cliArgs } = require('../pr-scale/common.cjs');
  const o = cliArgs(process.argv.slice(2), ['dir', 'ecosystem', 'since', 'out']);
  if (!o.dir || !o.ecosystem || !o.out) throw Error('Require --dir --ecosystem --out');
  const { kept, dropped } = collect({ dir: o.dir, ecosystem: o.ecosystem, since: o.since ?? '2026-01-01' });
  fs.appendFileSync(o.out, kept.map(k => JSON.stringify(k) + '\n').join(''));
  console.log(JSON.stringify({ ecosystem: o.ecosystem, kept: kept.length, dropped }));
}
module.exports = { fixCommits, candidate, collect };
