'use strict';
// Usage: node benchmarks/aacr/claude-usage-watch.cjs <claude.exe> [threshold 0.95] [interval seconds 120]
// Each check is one tiny Haiku request. Stops ocr-delegate-claude.cjs and aacr/claude.cjs runners (Windows).
// Polls Claude subscription utilization with a tiny Haiku call; at the threshold, stops both benchmark runners.
const { execFileSync, spawnSync } = require('node:child_process');
const [claude, threshold = '0.95', intervalSec = '120'] = process.argv.slice(2);
const log = m => console.log(new Date().toISOString(), m);

function probe() {
  const r = spawnSync(claude, ['--print', '--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--tools', '',
    '--no-session-persistence', '--setting-sources', ''], { input: 'Reply with OK', encoding: 'utf8', cwd: require('os').tmpdir(), timeout: 120000, windowsHide: true });
  const line = (r.stdout || '').split(/\r?\n/).find(l => l.includes('"rate_limit_event"'));
  if (!line) return { error: (r.stderr || r.stdout || '').slice(0, 200) };
  const info = JSON.parse(line).rate_limit_info, w = info.unifiedWindows || {};
  return { status: info.status, five: w.five_hour?.utilization, week: w.seven_day?.utilization, reset: w.five_hour?.resetsAt };
}

function stopRunners() {
  const ps = "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'ocr-delegate-claude.cjs|aacr[\\\\/]claude.cjs' } | ForEach-Object { $_.ProcessId }";
  const pids = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).split(/\s+/).filter(Boolean);
  for (const pid of pids) spawnSync('taskkill', ['/PID', pid, '/T', '/F'], { windowsHide: true });
  log(`stopped runner PIDs: ${pids.join(', ') || 'none running'}`);
}

(async () => {
  for (;;) {
    const p = probe();
    log(JSON.stringify(p));
    const used = Math.max(p.five ?? 0, p.week ?? 0);
    if (p.status === 'rejected' || used >= Number(threshold)) { log(`THRESHOLD REACHED (${used})`); stopRunners(); return; }
    await new Promise(r => setTimeout(r, Number(intervalSec) * 1000));
  }
})();
