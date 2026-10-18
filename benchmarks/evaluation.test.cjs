const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recover, blindedPacket, packetMarkdown } = require('./evaluation.cjs');
const { corpusHash, sha } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const corpus = { cases: [{ id: 'secret-case', variant: 'bug', contract: 'Documented inputs', diff: 'diff',
  context: [], files: [{ path: 'code.js', before: 'before', after: 'after' }],
  expectedBugs: [{ id: 'secret-answer', description: 'Hidden target', terms: ['target'] }], provenance: { url: 'private-provenance' } }] };
function source(id, status, startedAt = '2026-10-17T10:00:00Z') {
  return { file: id + '/run.json', run: { id, mode: 'live', startedAt, finishedAt: startedAt,
    provider: 'TEST', implementationSha256: 'frozen-source', lockfileSha256: 'lock', config: {},
    corpusSha256: corpusHash(corpus), results: [{ caseId: 'secret-case', repetition: 1,
      inputSha256: sha(inputFor(corpus.cases[0])), status, findings: [{ filePath: 'code.js', lineNumber: 1,
        issue: 'A real issue', suggestion: 'A remedy' }] }] } };
}
test('recovery preserves failed first attempts and retains successful later attempts separately', () => {
  const result = recover(corpus, [source('later', 'ok', '2026-10-17T11:00:00Z'), source('first', 'error')], ['secret-case']);
  assert.equal(result.run.results[0].status, 'error');
  assert.equal(result.attempts.length, 2);
  assert.deepEqual(result.run.sources.map(s => s.selectedFirstAttempt), [true, false]);
  assert.equal(result.labels.labels[0].verdict, 'pending');
});
test('recovery refuses mixed implementations, corrupt inputs, and conflicting copied runs', () => {
  const first = source('first', 'ok');
  const different = source('different', 'ok');
  different.run.implementationSha256 = 'changed';
  assert.throws(() => recover(corpus, [first, different], ['secret-case']), /Mixed source cohort/);
  const corrupt = source('corrupt', 'ok'); corrupt.run.results[0].inputSha256 = 'wrong';
  assert.throws(() => recover(corpus, [corrupt], ['secret-case']), /frozen planned input/);
  const duplicate = structuredClone(first); duplicate.run.results[0].status = 'error';
  assert.throws(() => recover(corpus, [first, duplicate], ['secret-case']), /Conflicting copies/);
});
test('unattempted cases remain in the plan and identical source copies are not double counted', () => {
  const expanded = structuredClone(corpus); expanded.cases.push({ ...expanded.cases[0], id: 'missing' });
  const first = source('first', 'ok'); first.run.corpusSha256 = corpusHash(expanded);
  const result = recover(expanded, [first, structuredClone(first)], ['secret-case', 'missing']);
  assert.equal(result.run.results.length, 1);
  assert.equal(result.run.plannedCases.length, 2);
  assert.equal(result.attempts.length, 1);
});
test('adjudication packet withholds tool identity, targets, variants, outcomes, and prior decisions', () => {
  const run = recover(corpus, [source('first', 'ok')], ['secret-case']).run;
  const { packet, mapping } = blindedPacket(corpus, run);
  const text = JSON.stringify(packet);
  for (const secret of ['secret-case', 'secret-answer', 'Hidden target', 'private-provenance', '"provider"', '"variant"', '"status"'])
    assert.ok(!text.includes(secret), secret);
  assert.equal(mapping.records[0].caseId, 'secret-case');
  assert.equal(packet.reviewer, null);
  assert.equal(packet.records.length, 1);
  assert.ok(!packetMarkdown(packet).includes('secret-answer'));
});
