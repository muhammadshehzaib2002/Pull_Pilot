'use strict';
// Where Pull Pilot's prompt bytes go on prepared AACR pull requests: system prompt, labelled diff and supplied
// context, per review group. Builds the same requests as the fixed-context adapter (codex.cjs) and makes no
// model calls, so a prompt change can be sized before any live run.
// Usage: node benchmarks/aacr/prompt-size.cjs [--store .benchmark-datasets/aacr] [--run <claude-run.json>] [--backend-dist dir] [--investigation true] [--out file]
// With --run, only the PRs that run completed are measured. --backend-dist sizes another build of the reviewer,
// for example an older commit compiled elsewhere.
const path = require('node:path');
const { read, writeJson, getObject, cliArgs } = require('../pr-scale/common.cjs');
const { preparedContext } = require('../pr-scale/snapshot-adapter.cjs');
const root = path.resolve(__dirname, '../..');

function measure({ store, run = null, backend, investigation = false }) {
  const { BaseAiProvider } = backend('services/ai/providers/base.provider.js');
  const { DiffFilterService } = backend('services/diff-filter.service.js'), grouping = backend('services/review-groups.js');
  const { resolveGroupRules } = backend('services/review-rules/planner.js');
  const { labelledReviewDiff } = backend('services/ai/review-anchors.js');
  const config = { ...backend('services/config.service.js').DEFAULT_AIPR_CONFIG, review_rules: { version: 1, builtin_packs: true, scoped: [] }, guidelines: [] };
  const probe = new class extends BaseAiProvider {
    async analyzeCode() { return []; }
    async completeJson() { throw Error('Offline measurement only'); }
    // Providers reserve 32 KiB for the tool transcript when investigation is on.
    prepare(diff, rules, context, options) { return this.prepareReview('CLAUDE', diff, rules, context, options, options.investigation ? 32 * 1024 : 0); }
  }('');
  const bytes = text => Buffer.byteLength(text, 'utf8');
  const done = run && new Set(run.results.filter(r => r.status === 'COMPLETE').map(r => r.caseId));
  const total = { pullRequests: 0, groups: 0, systemBytes: 0, diffBytes: 0, labelledDiffBytes: 0, contextBytes: 0 }, tooLarge = [];
  for (const item of read(path.join(store, 'lock.json')).cases) {
    if (done && !done.has(item.id)) continue;
    const snapshot = getObject(store, item.snapshotSha256), filtered = DiffFilterService.filterDiff(snapshot.diff, config), context = preparedContext(snapshot, backend, config);
    const plan = grouping.planReviewGroups(filtered.filteredDiff, filtered.ignoredFiles, context);
    const resolved = resolveGroupRules(plan, config, [], undefined, { REVIEW_RULE_PACKS_MODE: 'on' });
    total.pullRequests++;
    for (const group of plan.groups) {
      const labelled = labelledReviewDiff(group.diff);
      let request;
      try {
        request = probe.prepare(group.diff, resolved[group.id].ownerRules, grouping.contextForReviewGroup(context, group),
          { reviewGuidance: resolved[group.id].guidance, otherChanges: grouping.otherChangesForGroup?.(plan, group) || undefined, verifyFindings: true, ...(investigation ? { investigation: {} } : {}) });
      } catch (error) {
        if (error.reason !== 'ai-prompt-too-large') throw error;
        tooLarge.push({ caseId: item.id, diffBytes: bytes(group.diff), labelledDiffBytes: bytes(labelled) }); continue;
      }
      total.groups++; total.systemBytes += bytes(request.systemPrompt); total.diffBytes += bytes(group.diff);
      total.labelledDiffBytes += bytes(labelled); total.contextBytes += bytes(request.userPrompt) - bytes(labelled);
    }
  }
  const prompt = total.systemBytes + total.labelledDiffBytes + total.contextBytes, share = n => prompt ? Math.round(100 * n / prompt) : 0;
  return { schemaVersion: 1, method: 'Offline request construction with finding verification on' + (investigation ? ' and read-only investigation tools' : '') + '; first request only, bytes, not tokens. No model calls.', ...total,
    promptBytes: prompt, labelOverheadBytes: total.labelledDiffBytes - total.diffBytes,
    sharePercent: { system: share(total.systemBytes), labelledDiff: share(total.labelledDiffBytes), context: share(total.contextBytes) }, tooLarge };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['store', 'run', 'out', 'backend-dist', 'investigation']);
  if (!o['backend-dist']) require('../run.cjs').ensureBuilt();
  const dist = path.resolve(o['backend-dist'] ?? path.join(root, 'apps/backend/dist'));
  const value = measure({ investigation: o.investigation === 'true', store: path.resolve(o.store ?? '.benchmark-datasets/aacr'), run: o.run ? read(o.run) : null,
    backend: file => require(path.join(dist, file)) });
  if (o.out) writeJson(o.out, value);
  console.log(JSON.stringify(value, null, 2));
}
module.exports = { measure };
