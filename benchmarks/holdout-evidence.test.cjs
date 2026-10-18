'use strict';
// Handwritten language-semantics proofs, not execution of downloaded PR code.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('capturing an index after awaiting a value follows settlement order instead of input position', async () => {
  async function scenario(captureBeforeAwait) {
    let releaseFirst;
    const first = new Promise(resolve => { releaseFirst = resolve; });
    let index = 0;
    const work = [first, Promise.resolve('b')].map(async value => {
      if (captureBeforeAwait) {
        const currentIndex = index++;
        return [await value, currentIndex];
      }
      const mapper = (resolved, suppliedIndex) => [resolved, suppliedIndex];
      return mapper(await value, index++);
    });
    await new Promise(resolve => setImmediate(resolve));
    releaseFirst('a');
    return Promise.all(work);
  }
  assert.deepEqual(await scenario(false), [['a', 1], ['b', 0]]);
  assert.deepEqual(await scenario(true), [['a', 0], ['b', 1]]);
});

test('registering after abort does not replay abort and cleanup before registration leaves the listener retained', () => {
  const { getEventListeners } = require('node:events');
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const listener = () => { calls++; };
  controller.signal.removeEventListener('abort', listener); // Earlier cleanup.
  controller.signal.addEventListener('abort', listener, { once: true });
  controller.abort();
  assert.equal(calls, 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 1);
  controller.signal.removeEventListener('abort', listener);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});
