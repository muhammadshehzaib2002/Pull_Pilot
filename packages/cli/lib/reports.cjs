'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { oneLine, skipLabel, formatMarkdown } = require('./format.cjs');

function outputFormat(options, fallback = 'text') {
  if (options.json && options.markdown && !options.output) throw new Error('Use --output <directory> to save --json and --markdown together.');
  const shortcut = options.json ? 'json' : options.markdown ? 'markdown' : undefined;
  if (shortcut && options.format && shortcut !== options.format) throw new Error('Choose --format or a matching --json/--markdown shortcut.');
  const format = shortcut || options.format || fallback;
  if (!['text', 'json', 'markdown'].includes(format)) throw new Error('--format must be text, json or markdown.');
  return format;
}

function prepareOutput(options, cwd) {
  if (!options.output) return null;
  const directory = path.resolve(cwd, options.output);
  for (const name of ['report.json', 'report.md']) {
    try { fs.lstatSync(path.join(directory, name)); throw new Error(`Report already exists: ${path.join(directory, name)}. Choose a new output directory.`); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return directory;
}

const cell = value => oneLine(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}[\]()#+.!|]/g, '\\$&');
const code = value => { const text = oneLine(value); const ticks = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map(m => m[0].length)) + 1); return `${ticks} ${text} ${ticks}`; };
const fence = text => { const ticks = '`'.repeat(Math.max(2, ...[...String(text).matchAll(/`+/g)].map(m => m[0].length)) + 1); return `${ticks}\n${text}\n${ticks}`; };
function planMarkdown(payload) {
  if (payload.group) return ['# Pull Pilot source group', '', '**Prepared source, not a completed review.**', '',
    `Group: ${code(payload.group.id)}`, '', '## Review rules', '', fence(payload.rules), '',
    ...(payload.diff !== undefined ? ['## Assigned diff', '', fence(payload.diff)] : payload.files.flatMap(f => [`## ${cell(f.path)}`, '', fence(f.numberedSource)])), ''].join('\n');
  const coverage = payload.coverage, work = payload.mode === 'scan' ? 'audit' : 'review';
  return [`# Pull Pilot ${work} plan`, '', `**Preparation only. Your coding agent performs the ${work}. No files have been reviewed yet.**`, '',
    ...(payload.mode === 'scan' && payload.branch ? [cell(require('./git.cjs').describeBranch(payload.branch)), ''] : []),
    `${coverage.pending} pending, ${coverage.skipped} skipped; ${payload.groups.length} groups.`, '',
    `Estimated source tokens: ${payload.estimatedSourceTokens ?? payload.groups.reduce((n, g) => n + (g.estimatedSourceTokens || 0), 0)}. ${payload.tokenEstimateMethod || ''}`, '',
    '| Group | Files | Why grouped | Estimated source tokens |', '| --- | --- | --- | ---: |',
    ...payload.groups.map(g => `| ${code(g.id)} | ${g.paths.map(code).join(', ')} | ${cell(g.reason || '')} | ${g.estimatedSourceTokens || 0} |`), '',
    '## Exclusions', '', ...(payload.files.filter(f => f.status === 'SKIPPED').map(f => `- ${code(f.path)}: ${cell(skipLabel(f.reason))} (${code(f.reason)})`)), '',
    '## Next step', '', payload.shortInstruction || 'Ask your agent to audit this scope with Pull Pilot and report reviewed, skipped and pending files.',
    '', payload.instructions || '', ''].join('\n');
}

function emit({ payload, text, json, markdown, format, output, io }) {
  const structured = json ?? JSON.stringify(payload, null, 2) + '\n';
  const md = markdown ?? (payload.result ? formatMarkdown(payload) : planMarkdown(payload));
  // Stdout remains useful even if a later filesystem race prevents saving.
  io.stdout.write(format === 'json' ? structured : format === 'markdown' ? md : text);
  if (output) {
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'report.json'), structured, { flag: 'wx' });
    fs.writeFileSync(path.join(output, 'report.md'), md, { flag: 'wx' });
    io.stderr.write(`Saved reports: ${JSON.stringify(path.join(output, 'report.json'))}, ${JSON.stringify(path.join(output, 'report.md'))}\n`);
  }
}
module.exports = { outputFormat, prepareOutput, emit, planMarkdown, cell, code, fence };
