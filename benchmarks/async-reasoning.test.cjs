const { test } = require('node:test');
const assert = require('node:assert/strict');

// Authored language-semantics controls. These do not measure model accuracy.
async function inputs(run) {
  let release;
  const first = new Promise(resolve => { release = resolve; });
  const result = run([first, Promise.resolve('second')]);
  await new Promise(resolve => setImmediate(resolve));
  release('first');
  return result;
}
test('callback-provided indexes remain positional despite out-of-order settlement', async () => {
  const result = await inputs(values => Promise.all(values.map(async (value, index) => [await value, index])));
  assert.deepEqual(result, [['first', 0], ['second', 1]]);
});
test('an increment after await is correct in a genuinely sequential loop', async () => {
  const result = await inputs(async values => {
    let index = 0;
    const output = [];
    for (const value of values) output.push([await value, index++]);
    return output;
  });
  assert.deepEqual(result, [['first', 0], ['second', 1]]);
});
test('Promise.all result ordering does not repair a shared counter incremented after await', async () => {
  const result = await inputs(values => {
    let index = 0;
    return Promise.all(values.map(async value => [await value, index++]));
  });
  assert.deepEqual(result, [['first', 1], ['second', 0]]);
});

test('capturing the shared index before await preserves delayed and ordinary input positions', async () => {
  // Authored reproduction of the proposed operation order, not evaluation or
  // execution of a model-generated string or third-party source file.
  const captureBeforeAwait = values => {
    let index = 0;
    const mapper = (value, position) => [value, position];
    return Promise.all(values.map(async value => {
      const currentIdx = index++;
      const returnValue = await mapper(await value, currentIdx);
      return returnValue;
    }));
  };
  assert.deepEqual(await inputs(captureBeforeAwait), [['first', 0], ['second', 1]]);
  assert.deepEqual(await captureBeforeAwait(['first', 'second']), [['first', 0], ['second', 1]]);
  assert.deepEqual(await captureBeforeAwait([]), []);
});
test('ordinary coercion controls do not imply Symbol and RegExp arguments are safe', () => {
  assert.equal('null undefined 12 true'.includes(null), true);
  assert.equal('null undefined 12 true'.includes(undefined), true);
  assert.throws(() => 'product'.includes(Symbol('query')), TypeError);
  assert.throws(() => 'product'.includes(/query/), TypeError);
});

test('a rejected input still occupies its original position for concurrent mapper indexes', async () => {
  let index = 0;
  const values = [Promise.reject(new Error('input failed')), Promise.resolve('second')];
  const observed = await Promise.all(values.map(async value => {
    const currentIndex = index++;
    try { return [await value, currentIndex]; }
    catch { return ['rejected', currentIndex]; }
  }));
  assert.deepEqual(observed, [['rejected', 0], ['second', 1]]);
  // A gap among successful callbacks is correct: indexes denote source slots.
});

test('later rejection or resolution cannot replace the original promise settlement', async () => {
  const first = new Error('first rejection');
  const value = new Promise((resolve, reject) => {
    reject(first); reject(new Error('second rejection')); resolve('ignored');
  });
  await assert.rejects(value, error => error === first);
});
