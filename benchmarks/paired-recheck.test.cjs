'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sha } = require('./pr-scale/common.cjs');
const { selectInputs } = require('./paired-recheck.cjs');

test('selects frozen cases in the requested order and fails closed on drift or unknown ids', () => {
  const inputs = [{ caseId: 'a' }, { caseId: 'b' }];
  const plan = { inputsSha256: sha(inputs) };
  assert.deepEqual(selectInputs(plan, inputs, ['b', 'a']).map(i => i.caseId), ['b', 'a']);
  assert.throws(() => selectInputs(plan, inputs, ['c']), /Unknown case/);
  assert.throws(() => selectInputs(plan, inputs, []), /Unknown case/);
  assert.throws(() => selectInputs(plan, [...inputs, { caseId: 'c' }], ['a']), /changed/);
});
