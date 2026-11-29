'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verdict } = require('./report.cjs');

test('verdicts follow the pass/fail rules', () => {
  assert.deepEqual(verdict(true, true)[0], 'PASS');
  assert.deepEqual(verdict(true, false)[0], 'FAIL');
  assert.deepEqual(verdict(false, false)[0], 'PASS');
  assert.deepEqual(verdict(false, true)[0], 'FAIL');
});
