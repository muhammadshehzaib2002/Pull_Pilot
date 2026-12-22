'use strict';

// Runs the real compiled engine (npm run build first). No provider is ever called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { main } = require('./main.cjs');
const { makeRepo, write, sink, tempConfigDir } = require('./fixtures.cjs');

async function cli(t, dir, argv) {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t) }, cwd: dir, stdout, stderr });
  return { code, out: stdout.text(), err: stderr.text() };
}

const files = {
  'src/pay.ts': 'export function processPayment(id: string) {\n  return id;\n}\n',
  'src/admin/pay.ts': 'export function processPayment(id: string) {\n  return id + "!";\n}\n',
  'src/hook.ts': "import { processPayment } from './pay';\nexport function onHook() {\n  return processPayment('a');\n}\n",
  'src/pay.test.ts': "import { processPayment } from './pay';\nit('pays', () => { processPayment('1'); });\n",
  'src/broken.ts': 'export function ((( {{',
};

test('context callers, tests and siblings print JSON facts and write a hash cache', async t => {
  const dir = makeRepo(t, files);
  const callers = await cli(t, dir, ['context', 'callers', 'src/pay.ts:processPayment']);
  assert.equal(callers.code, 0, callers.err);
  const result = JSON.parse(callers.out);
  assert.equal(result.matches.length, 1);
  assert.deepEqual(result.matches[0].callers.map(c => `${c.path}:${c.line}`), ['src/hook.ts:3']);
  assert.equal(result.coverage.filesIndexed, 5);
  assert.equal(result.coverage.filesSkipped, 0);
  const cache = path.join(dir, '.git/pullpilot/call-graph-v1.json');
  assert.ok(fs.existsSync(cache));

  const again = JSON.parse((await cli(t, dir, ['context', 'callers', 'src/pay.ts:processPayment'])).out);
  assert.equal(again.coverage.freshlyParsed, 0);
  assert.ok(again.coverage.fromCache >= 5);

  const tests = JSON.parse((await cli(t, dir, ['context', 'tests', 'processPayment'])).out);
  assert.ok(tests.matches.every(m => m.tests.every(hit => hit.path === 'src/pay.test.ts')));
  const siblings = JSON.parse((await cli(t, dir, ['context', 'siblings', 'src/pay.ts:processPayment'])).out);
  assert.equal(siblings.matches[0].siblings[0].path, 'src/admin/pay.ts');
});

test('context graph reports the symbols a diff changes; unknown symbols and bad usage are safe', async t => {
  const dir = makeRepo(t, files);
  write(dir, { 'src/pay.ts': 'export function processPayment(id: string) {\n  return id.trim();\n}\n' });
  const graph = JSON.parse((await cli(t, dir, ['context', 'graph'])).out);
  assert.equal(graph.matches[0].symbol.qualifiedName, 'processPayment');
  assert.equal(graph.matches[0].callers[0].path, 'src/hook.ts');
  assert.equal(graph.matches[0].tests[0].path, 'src/pay.test.ts');
  assert.equal(graph.matches[0].siblings[0].reason, 'parallel-route');
  assert.deepEqual(JSON.parse((await cli(t, dir, ['context', 'callers', 'nope'])).out).matches, []);
  assert.equal((await cli(t, dir, ['context', 'callers'])).code, 2);
  assert.equal((await cli(t, dir, ['context', 'graph', 'extra'])).code, 2);
});
