const { test } = require('node:test');
const assert = require('node:assert/strict');

test('the literal-search clean warning misstates JavaScript includes coercion', () => {
  for (const value of [undefined, null, 1, false]) assert.doesNotThrow(() => 'product'.includes(value));
  assert.equal('null-product'.includes(null), true);
  assert.equal('undefined-product'.includes(undefined), true);
});
test('regex syntax failure is valid additional evidence but not the frozen wildcard false-match trigger', () => {
  const name = 'axb';
  assert.equal(name.includes('a.b'), false);
  assert.equal(new RegExp('a.b').test(name), true); // Frozen target: a literal query matches an unrelated name.
  assert.doesNotThrow(() => name.includes('['));
  assert.throws(() => new RegExp('['), SyntaxError); // Additional warning uses a different trigger and consequence.
});
test('suggested catalog fallback can contradict the immutable receipt-price contract', () => {
  const line = { productId: 'p1', unitPriceCents: 2500, quantity: 1 };
  const catalog = { p1: { priceCents: 9000 } };
  const reviewedReceipt = record => record.unitPriceCents * record.quantity;
  const suggestedReceipt = record => (Number.isFinite(record.unitPriceCents) ? record.unitPriceCents : catalog[record.productId]?.priceCents) * record.quantity;
  assert.equal(reviewedReceipt(line), 2500);
  assert.equal(suggestedReceipt(line), 2500);
  const unsupportedMissingSnapshot = { productId: 'p1', quantity: 1 };
  assert.equal(suggestedReceipt(unsupportedMissingSnapshot), 9000);
  // This reproduces unsafe fallback semantics on the model's own hypothetical input;
  // it does not establish that missing snapshots occur in the application.
});
test('suggested missing-cache guard can report successful unpublication while retaining public cached data', () => {
  const product = { id: 'p1', published: true };
  const publicEntries = new Map([['p1', { ...product }]]);
  const wrongCacheHandle = { publicEntries };
  product.published = false;
  if (wrongCacheHandle && typeof wrongCacheHandle.delete === 'function') wrongCacheHandle.delete(product.id);
  assert.equal(publicEntries.get('p1').published, true);
  // The missing handle is hypothetical; silently skipping invalidation is still an unsafe remedy for it.
});

test('catching regex syntax errors and returning no matches violates literal-search behavior', () => {
  const names = ['(unclosed'];
  const query = '(unclosed';
  assert.deepEqual(names.filter(name => name.includes(query)), names);
  let result;
  try { const pattern = new RegExp(query); result = names.filter(name => pattern.test(name)); }
  catch { result = []; }
  assert.deepEqual(result, []);
  // A true crash warning can still include a remedy that loses legitimate matches.
});

test('a truthiness-based catalog fallback replaces a valid captured zero price', () => {
  const line = { unitPriceCents: 0, quantity: 2 };
  const currentCatalogPrice = 9000;
  assert.equal(line.unitPriceCents * line.quantity, 0);
  assert.equal((line.unitPriceCents || currentCatalogPrice) * line.quantity, 18000);
  // Avoiding NaN is not sufficient: valid captured boundary prices must survive.
});
