'use strict';
// Reads Claude subscription utilization from the rate_limit_event Claude Code prints in stream-json mode.
// Each check is one tiny Haiku request. Usage: node benchmarks/aacr/claude-usage.cjs [path to claude]
const os = require('node:os');
const { spawnSync } = require('node:child_process');

/** Picks the rate_limit_event out of stream-json output; utilization is 0..1 per window. */
function parseUsage(stdout) {
  const line = String(stdout || '').split(/\r?\n/).find(l => l.includes('"rate_limit_event"'));
  if (!line) return null;
  const info = JSON.parse(line).rate_limit_info ?? {}, w = info.unifiedWindows ?? {};
  const fiveHour = w.five_hour?.utilization ?? null, week = w.seven_day?.utilization ?? null;
  const iso = s => s ? new Date(s * 1000).toISOString() : null;
  return { status: info.status ?? null, fiveHour, week, used: Math.max(fiveHour ?? 0, week ?? 0),
    resetsAt: iso(w.five_hour?.resetsAt), weekResetsAt: iso(w.seven_day?.resetsAt), overage: info.isUsingOverage === true };
}

function probe(claude) {
  const r = spawnSync(claude, ['--print', '--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--tools', '',
    '--no-session-persistence', '--setting-sources', ''], { input: 'Reply with OK', encoding: 'utf8', cwd: os.tmpdir(), timeout: 120000, windowsHide: true });
  return parseUsage(r.stdout) ?? { error: String(r.stderr || r.stdout || r.error || 'no rate_limit_event').slice(0, 300) };
}

if (require.main === module) console.log(JSON.stringify(probe(process.argv[2] ?? require('./claude-client.cjs').findBinary()), null, 2));
module.exports = { parseUsage, probe };
