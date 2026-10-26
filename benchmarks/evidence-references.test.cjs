const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { reviewEvidenceReferences } = require('../apps/backend/dist/services/ai/review-evidence-references.js');
const { validateReviewEvidence } = require('../apps/backend/dist/services/ai/review-evidence-validation.js');
const { labelledReviewDiff } = require('../apps/backend/dist/services/ai/review-anchors.js');
const { cases } = require('./corpus.json');
const schema = require('./aacr/codex-output-schema.json');

// Offline transport regressions from the six citation-failure cases documented
// in review-quality-domain-context-20261022.md. No model findings are replayed
// or reclassified: these checks establish ID resolution, not defect detection.
const ids = ['seed-payments-signature-bypass-bug', 'seed-payments-declined-as-paid-bug',
  'seed-payments-out-of-order-webhook-bug', 'seed-payments-webhook-replay-bug',
  'seed-products-variant-price-clean', 'seed-orders-create-retry-bug'];
for (const id of ids) {
  test(`evidence IDs resolve supplied changed causes without copied citations: ${id}`, () => {
    const item = cases.find(c => c.id === id);
    assert.ok(item, 'Frozen fixture must exist');
    const refs = [...reviewEvidenceReferences(item.diff).values()];
    assert.ok(refs.length);
    const prompt = labelledReviewDiff(item.diff);
    // Validate both before and after changes when present, including removed
    // guards whose unchanged dangerous operations are not legal changed causes.
    for (const ref of refs) {
      assert.ok(prompt.includes(`evidence ${ref.id}`));
      const finding = { evidence: { trigger: 'Transport fixture only.', before: 'Before state.',
        after: 'After state.', fixPreserves: 'Preserve the supplied contract.', references: [{ id: ref.id }] } };
      const result = validateReviewEvidence({ schemaVersion: 2, findings: [finding] }, [finding], item.diff, undefined, 60000);
      assert.deepEqual(result[0].references, [{ path: ref.path, side: ref.side, lineNumber: ref.lineNumber,
        sourceLineHash: crypto.createHash('sha256').update(ref.text.trim()).digest('hex') }]);
    }
  });
}

test('delegated structured output requests exactly one ID-only reference', () => {
  const references = schema.properties.findings.items.properties.evidence.properties.references;
  assert.equal(references.minItems, 1);
  assert.equal(references.maxItems, 1);
  assert.equal(references.items.additionalProperties, false);
  assert.deepEqual(references.items.required, ['id']);
  assert.deepEqual(Object.keys(references.items.properties), ['id']);
  assert.match([...reviewEvidenceReferences(cases[0].diff).keys()][0], new RegExp(references.items.properties.id.pattern));
});
