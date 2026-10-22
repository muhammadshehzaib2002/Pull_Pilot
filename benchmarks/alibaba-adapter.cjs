// Alibaba OCR JSON is vendor evidence. Never run PullPilot's deduper over it.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sha } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');

function fixtureFiles(item) {
  const seen = new Set();
  return [...item.files, ...inputFor(item).context.files.map(file => ({ path: file.path, before: file.content, after: file.content }))].map(file => {
    const name = file.path;
    if (typeof name !== 'string' || !name || /[\\:\x00-\x1f]/.test(name) || name.startsWith('/')
      || name.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git'
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || /[. ]$/.test(part))
      || seen.has(name.toLowerCase()) || !['before', 'after'].every(side => typeof file[side] === 'string' || file[side] === null)) throw new Error('Unsafe or colliding fixture path/content');
    seen.add(name.toLowerCase());
    return file;
  });
}

function materialize(item, destination, env) {
  if (fs.existsSync(destination)) throw new Error('Fixture destination must be fresh');
  const files = fixtureFiles(item); // Validate the entire fixture before writing anything.
  fs.mkdirSync(destination, { recursive: true });
  const git = args => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Benchmark', '-c', 'user.email=benchmark@example.invalid', ...args],
  { cwd: destination, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 15000 });
  git(['init', '--quiet']);
  git(['config', 'core.hooksPath', path.join(destination, '.git', 'disabled-hooks')]);
  for (const phase of ['before', 'after']) {
    for (const file of files) {
      const target = path.resolve(destination, file.path);
      if (!target.startsWith(path.resolve(destination) + path.sep)) throw new Error('Unsafe fixture destination');
      if (file[phase] === null) { if (fs.existsSync(target)) fs.unlinkSync(target); continue; }
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, file[phase]);
    }
    git(['add', '--all']); git(['commit', '--quiet', '--allow-empty', '-m', phase === 'before' ? 'Base' : 'Change']);
  }
  return { inputSha256: sha(inputFor(item)), sourceTreesSha256: sha(files),
    baseSha: git(['rev-parse', 'HEAD^']).toString().trim(), headSha: git(['rev-parse', 'HEAD']).toString().trim() };
}

function normalizeOcr(raw, { exitCode, expectedPaths, model, provider, expectedBase, expectedHead }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || !(Array.isArray(raw.comments) || raw.comments === null && raw.summary?.comments === 0)) throw new Error('Invalid OCR JSON envelope');
  const categories = { bug: 'BUG', security: 'SECURITY', performance: 'PERFORMANCE', maintainability: 'MAINTAINABILITY', test: 'TESTING', style: 'STYLE' };
  const findings = (raw.comments || []).map(comment => {
    if (!comment || typeof comment.path !== 'string' || typeof comment.content !== 'string' || !comment.content.trim()
      || !Number.isSafeInteger(comment.start_line) || comment.start_line < 0
      || comment.suggestion_code !== undefined && typeof comment.suggestion_code !== 'string') throw new Error('Invalid OCR finding');
    return { filePath: comment.path, lineNumber: comment.start_line,
      agentType: categories[comment.category] || 'CORRECTNESS', priority: ['critical', 'high', 'medium', 'low'].includes(comment.severity) ? comment.severity.toUpperCase() : 'INFO',
      issue: comment.content, suggestion: comment.suggestion_code || '', vendor: comment };
  });
  const manifest = raw.manifest;
  const coverage = manifest?.coverage;
  const complete = new Set([...(coverage?.completed || []), ...(coverage?.reused || [])].map(file => file.path));
  const selected = new Set((coverage?.selected || []).map(file => file.path));
  const identityMatches = raw.llm?.model === model && raw.llm?.provider === provider;
  const validCoverage = manifest?.schema_version === 'ocr.run-manifest/v1' && manifest.operation === 'review'
    && Array.isArray(coverage?.completed) && Array.isArray(coverage?.selected)
    && Array.isArray(coverage?.failed) && Array.isArray(coverage?.waived)
    && coverage.failed.length === 0 && coverage.waived.length === 0 && !manifest.run_failure
    && selected.size === expectedPaths.length
    && expectedPaths.every(file => complete.has(file) && selected.has(file))
    && (!expectedBase || manifest.input?.resolved_base === expectedBase)
    && (!expectedHead || manifest.input?.resolved_head === expectedHead);
  const ok = exitCode === 0 && raw.status === 'complete' && manifest?.terminal_state === 'complete'
    && validCoverage && identityMatches && !raw.summary?.budget_exceeded;
  const count = name => Number.isSafeInteger(raw.summary?.[name]) && raw.summary[name] >= 0 ? raw.summary[name] : null;
  const noUsageReceipt = !ok && raw.summary?.total_tokens === 0;
  return { status: ok ? 'ok' : 'error', findings,
    error: ok ? undefined : !identityMatches ? 'ocr-model-identity-mismatch' : 'ocr-incomplete-review',
    usage: noUsageReceipt ? [] : [{ provider: provider === 'gemini' ? 'GEMINI' : 'GROK', model: raw.llm?.model || model,
      inputTokens: count('input_tokens'), outputTokens: count('output_tokens'),
      cachedInputTokens: count('cache_read_tokens'), cacheWriteTokens: count('cache_write_tokens') }],
    vendorSummary: raw.summary, vendorCoverage: coverage, vendorStatus: raw.status,
    vendorRetryReport: raw.retry_report, vendorToolCalls: raw.tool_calls };
}
module.exports = { fixtureFiles, materialize, normalizeOcr };
