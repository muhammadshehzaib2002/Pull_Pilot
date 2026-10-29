'use strict';
const fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto');
const SKILLS = ['pull-pilot', 'pull-pilot-delegate', 'pull-pilot-scan'];
const TARGETS = { codex: '.agents/skills', claude: '.claude/skills', cline: '.cline/skills', cursor: '.cursor/rules' };
// These read the shared .agents/skills folder (per each vendor's skills docs), so they install the codex files.
const ALIASES = { copilot: 'codex', gemini: 'codex', windsurf: 'codex' };
/** Which assistants pick up each target's files. */
const READ_BY = { codex: ['Codex', 'GitHub Copilot CLI', 'Gemini CLI', 'Windsurf'], claude: ['Claude Code'], cline: ['Cline'], cursor: ['Cursor'] };
const inside = (root, filename) => { const rel = path.relative(root, filename); return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };

function safeTarget(root, relative) {
  const filename = path.resolve(root, relative);
  if (!inside(root, filename)) throw new Error('Agent integration path escapes the project.');
  let current = root;
  for (const segment of path.relative(root, filename).split(path.sep)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Refusing symlink in agent integration path: ${JSON.stringify(current)}`);
      if (!inside(root, fs.realpathSync(current))) throw new Error('Agent integration resolves outside the project.');
    } catch (e) { if (e.code === 'ENOENT') break; throw e; }
  }
  return filename;
}

function assetFiles(root, directory) {
  const found = [];
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Agent assets cannot contain symlinks.');
    if (entry.isDirectory()) found.push(...assetFiles(root, relative));
    else if (entry.isFile()) found.push(relative);
    else throw new Error('Unsupported agent asset.');
  }
  return found;
}

function install({ root, agent, dryRun = false, force = false, assets = path.resolve(__dirname, '../dist/agent-assets') }) {
  const chosen = agent === 'all' ? Object.keys(TARGETS) : [Object.hasOwn(ALIASES, agent) ? ALIASES[agent] : agent];
  if (chosen.some(name => !Object.hasOwn(TARGETS, name))) throw new Error(`Choose ${CHOICES}.`);
  root = fs.realpathSync(root);
  const entries = [];
  for (const name of chosen) {
    const sources = name === 'cursor' ? ['rules/pullpilot.mdc'] : SKILLS.flatMap(skill => assetFiles(assets, 'skills/' + skill));
    for (const source of sources) {
      const relative = name === 'cursor' ? '.cursor/rules/pullpilot.mdc' : TARGETS[name] + '/' + source.slice('skills/'.length);
      const filename = safeTarget(root, relative), content = fs.readFileSync(path.join(assets, source));
      let status = 'CREATE';
      try { status = fs.readFileSync(filename).equals(content) ? 'UNCHANGED' : force ? 'UPDATE' : 'CONFLICT'; }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      entries.push({ agent: name, readBy: READ_BY[name], path: relative, filename, content, status, sha256: createHash('sha256').update(content).digest('hex') });
    }
  }
  if (!dryRun && entries.some(e => e.status === 'CONFLICT')) throw new Error('Agent integration files differ. No files were written. Use --dry-run to inspect, or --force to replace only Pull Pilot integration files.');
  if (!dryRun) for (const entry of entries) {
    if (entry.status === 'UNCHANGED') continue;
    safeTarget(root, entry.path);
    fs.mkdirSync(path.dirname(entry.filename), { recursive: true });
    safeTarget(root, entry.path);
    fs.writeFileSync(entry.filename, entry.content, { flag: entry.status === 'CREATE' ? 'wx' : 'w' });
  }
  return { schemaVersion: 1, action: 'AGENT_INTEGRATION_INSTALL', scope: 'project', dryRun,
    status: entries.some(e => e.status === 'CONFLICT') ? 'CONFLICT' : dryRun ? 'PREVIEW' : 'INSTALLED',
    files: entries.map(({ filename, content, ...entry }) => entry),
    instructions: 'Start a new agent session or reload the project. Ask: Review my changes with Pull Pilot. For full audits: Audit this project with Pull Pilot. Discovery depends on the host settings; no model was started and no source was reviewed.' };
}
function formatText(payload) {
  return [`Pull Pilot integrations · ${payload.scope} · ${payload.status}`, ...payload.files.map(f => `${f.status}: ${JSON.stringify(f.path)} (${f.readBy.join(', ')})`), '', payload.instructions, ''].join('\n');
}
const CHOICES = [...Object.keys(TARGETS), ...Object.keys(ALIASES)].join(', ') + ' or all';
module.exports = { SKILLS, TARGETS, ALIASES, READ_BY, CHOICES, install, formatText, safeTarget };
