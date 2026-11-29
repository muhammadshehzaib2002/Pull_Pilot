'use strict';
// Converts `pullpilot review --format json` output into SARIF 2.1.0 so BenchProctor's
// score_sarif.py can score it. Reads files only; never runs benchmark code.
//
//   node benchmarks/benchproctor/to-sarif.cjs <out.sarif> <review.json> [more.json ...]
//
// Only confirmed findings count by default. Pass --include-possible to also count the
// "worth a look" list (reported separately by Pull Pilot, never merged into findings).
const fs = require('node:fs');

function toPosix(p) { return String(p || '').replace(/\\/g, '/'); }

function resultFor(finding, level) {
  const line = Number(finding.lineNumber);
  return {
    ruleId: String(finding.agentType || 'pullpilot'),
    level,
    message: { text: String(finding.issue || finding.uncertainty || 'Pull Pilot finding') },
    locations: [{ physicalLocation: {
      artifactLocation: { uri: toPosix(finding.filePath) },
      region: { startLine: Number.isInteger(line) && line > 0 ? line : 1 },
    } }],
    properties: { priority: finding.priority ?? null },
  };
}

/** @param {object[]} payloads parsed review JSON documents */
function toSarif(payloads, { includePossible = false } = {}) {
  const results = [];
  for (const payload of payloads) {
    const result = payload && payload.result ? payload.result : payload || {};
    for (const f of result.findings || []) if (f && f.filePath) results.push(resultFor(f, 'warning'));
    if (includePossible) for (const f of result.possible || []) if (f && f.filePath) results.push(resultFor(f, 'note'));
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'pullpilot', informationUri: 'https://github.com/TheAuditorTool/BenchProctor', rules: [] } }, results }],
  };
}

function main(argv) {
  const args = argv.filter(a => a !== '--include-possible');
  const includePossible = args.length !== argv.length;
  const [out, ...inputs] = args;
  if (!out || !inputs.length) {
    process.stderr.write('Usage: to-sarif.cjs <out.sarif> <review.json> [more.json ...] [--include-possible]\n');
    return 2;
  }
  const payloads = inputs.map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  const sarif = toSarif(payloads, { includePossible });
  fs.writeFileSync(out, JSON.stringify(sarif, null, 2));
  process.stdout.write(`Wrote ${sarif.runs[0].results.length} result(s) to ${out}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { toSarif };
