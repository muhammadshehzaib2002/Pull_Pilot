'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeSet } = require('./make-set.cjs');

const pair = (id, group) => ({ id, repo: `o/${id}`, group, hint: false, synthetic: true, published: '2026-02-01', cwes: ['CWE-22'], summary: 'Path traversal',
  hunks: [{ path: 'a.go', start_line: 5, end_line: 7 }, { path: 'a.go', start_line: 20, end_line: 21 }],
  cases: [{ id: `${id}@bug`, instanceId: id, repository: `o/${id}`, prNumber: 0, url: 'u', language: 'Go', baseSha: 'f', headSha: 'p', snapshotSha256: 's1' },
    { id: `${id}@fixed`, instanceId: id, repository: `o/${id}`, prNumber: 0, url: 'u', language: 'Go', baseSha: 'p', headSha: 'f', snapshotSha256: 's2' }] });

test('each pair gives one real bug at the reversed hunks and a control with no references, sharing a split', () => {
  const { dataset, lock, set } = makeSet({ pairs: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => pair(id, 'Go')) });
  assert.equal(dataset.instances.length, 12);
  assert.deepEqual(dataset.instances.find(i => i.id === 'a@fixed').referenceComments, []);
  assert.deepEqual(dataset.instances.find(i => i.id === 'a@bug').referenceComments.map(r => [r.start_line, r.end_line]), [[5, 7], [20, 21]]);
  assert.deepEqual(set.realBugs.find(b => b.caseId === 'a@bug'), { id: 'a@bug:r0', caseId: 'a@bug', members: ['r0', 'r1'] });
  assert.equal(set.prs.filter(p => p.split === 'holdout').length, 2, 'every third of six is held back');
  for (const p of set.prs) assert.equal(set.controls.find(c => c.caseId === p.caseId.replace('@bug', '@fixed')).split, p.split);
  assert.equal(lock.cases.find(c => c.id === 'a@bug').snapshotSha256, 's1');
  assert.ok(!JSON.stringify(lock).includes('Path traversal'), 'the lock carries no answer');
});
