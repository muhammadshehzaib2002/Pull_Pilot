'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const backendRequire = createRequire(path.resolve(__dirname, '../apps/backend/package.json'));
const { parseDocument } = backendRequire('yaml');
const document = parseDocument(fs.readFileSync(path.resolve(__dirname, '../.gitlab-ci.yml'), 'utf8'), { uniqueKeys: true });
assert.deepEqual(document.errors, [], 'CI configuration must parse without duplicate keys');
const ci = document.toJS();
const checks = ['backend-tests', 'web-tests', 'cli-tests', 'offline-benchmarks'];

// Only the expression subset used by this config. Unknown syntax fails loudly;
// this checks routing regressions locally, not GitLab's full configuration schema.
function matches(expression, variables) {
  return expression.split(' && ').every(term => {
    let m;
    if ((m = term.match(/^\$(\w+) == "([^"]*)"$/))) return variables[m[1]] === m[2];
    if ((m = term.match(/^\$(\w+) =~ \/(.*)\/$/))) return new RegExp(m[2]).test(variables[m[1]] ?? '');
    if ((m = term.match(/^\$(\w+)$/))) return Boolean(variables[m[1]]);
    throw Error('Unsupported rules expression: ' + term);
  });
}
function admitted(rules, variables) {
  const rule = rules.find(r => !r.if || matches(r.if, variables));
  return Boolean(rule && rule.when !== 'never');
}
function pipeline(variables) {
  if (!admitted(ci.workflow.rules, variables)) return [];
  return [...checks, 'release-cli'].filter(name => admitted(ci[name].rules ?? ci[ci[name].extends].rules, variables));
}

for (const branch of ['master', 'feature/ci', 'cli-v1.2.3']) {
  test('branch push runs checks without publishing: ' + branch, () => {
    assert.deepEqual(pipeline({ CI_PIPELINE_SOURCE: 'push', CI_COMMIT_BRANCH: branch }), checks);
  });
}
test('open merge requests suppress duplicate push pipelines but run MR checks', () => {
  const branch = { CI_COMMIT_BRANCH: 'feature/ci', CI_OPEN_MERGE_REQUESTS: 'project!42' };
  assert.deepEqual(pipeline({ ...branch, CI_PIPELINE_SOURCE: 'push' }), []);
  assert.deepEqual(pipeline({ CI_PIPELINE_SOURCE: 'merge_request_event', CI_OPEN_MERGE_REQUESTS: 'project!42' }), checks);
});
test('release tags retain the release pipeline, including manually run tag pipelines', () => {
  for (const source of ['push', 'web']) {
    assert.deepEqual(pipeline({ CI_PIPELINE_SOURCE: source, CI_COMMIT_TAG: 'cli-v1.2.3' }), ['release-cli']);
  }
});
test('other tags, scheduled branches and API-triggered branches do not publish or run checks', () => {
  for (const tag of ['v1.2.3', 'cli-v1.2', 'cli-v1.2.3-beta', 'cli-v1x2x3']) {
    assert.deepEqual(pipeline({ CI_PIPELINE_SOURCE: 'push', CI_COMMIT_TAG: tag }), []);
  }
  for (const source of ['schedule', 'api', 'web', 'trigger', 'parent_pipeline']) {
    assert.deepEqual(pipeline({ CI_PIPELINE_SOURCE: source, CI_COMMIT_BRANCH: 'master' }), []);
  }
});
test('all check jobs block on failure and publishing is confined to the release job', () => {
  assert.deepEqual(ci.stages, ['test', 'release']);
  const ordinary = Object.entries(ci).filter(([, value]) => value?.script);
  assert.deepEqual(ordinary.map(([name]) => name).sort(), [...checks, 'release-cli'].sort());
  for (const name of checks) {
    const job = ci[name];
    assert.equal(job.extends, '.node-check');
    assert.equal(ci['.node-check'].stage, 'test');
    assert.notEqual(job.allow_failure, true);
    assert.notEqual(ci['.node-check'].allow_failure, true);
    assert.ok(job.script.every(command => typeof command === 'string'));
    assert.ok(job.script.every(command => !/publish|--mode live|benchmark:aacr:codex/.test(command)));
  }
  assert.equal(ci['release-cli'].stage, 'release');
  assert.ok(ci['release-cli'].script.includes('node packages/cli/scripts/publish-gitlab-release.cjs'));
});
test('fresh checkouts generate database and Next.js types before compiling', () => {
  const before = (name, first, second) => {
    const commands = ci[name].script;
    assert.ok(commands.indexOf(first) >= 0, name + ' must generate its types');
    assert.ok(commands.indexOf(second) > commands.indexOf(first), name + ' must generate types before compilation');
  };
  for (const name of ['backend-tests', 'offline-benchmarks']) {
    before(name, 'npm run prisma:generate', 'npm run build --workspace=apps/backend');
  }
  before('web-tests', 'npm exec --workspace=apps/web -- next typegen',
    'npm exec --workspace=apps/web -- tsc --noEmit --incremental false');
});
