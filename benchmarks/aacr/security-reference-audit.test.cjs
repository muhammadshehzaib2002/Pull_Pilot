'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sha } = require('../pr-scale/common.cjs');
const { selectUnaudited } = require('./security-reference-audit.cjs');

const ref = (category, line) => ({ path: 'a.ts', side: 'right', start_line: line, end_line: line, category });

test('selects only security references on completed PRs that no earlier decision covers, in dataset order', () => {
  const dataset = { instances: [
    { id: 'skipped@1', referenceComments: [ref('Security Vulnerability', 1)] },
    { id: 'done@2', referenceComments: [ref('Security Vulnerability', 1), ref('Code Defect', 2), ref('Security Vulnerability', 3)] },
    { id: 'done@3', referenceComments: [ref('Security Vulnerability', 4)] },
  ] };
  const rows = selectUnaudited(dataset, new Set(['done@2', 'done@3']), [{ caseId: 'done@2', referenceId: 'r0' }]);
  assert.deepEqual(rows.map(r => `${r.caseId}:${r.referenceId}`), ['done@2:r2', 'done@3:r0']);
  assert.equal(rows[0].referenceSha256, sha(dataset.instances[1].referenceComments[2]));
});

test('selects nothing when every completed security reference was already audited', () => {
  const dataset = { instances: [{ id: 'done@1', referenceComments: [ref('Security Vulnerability', 1)] }] };
  assert.deepEqual(selectUnaudited(dataset, new Set(['done@1']), [{ caseId: 'done@1', referenceId: 'r0' }]), []);
});
