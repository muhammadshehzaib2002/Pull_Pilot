'use strict';

// Builds real provider objects from the compiled backend; no request is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('./engine.cjs');
const { PROVIDERS } = require('./config.cjs');

test('every configurable provider loads from the compiled backend', () => {
  const backend = engine.loadBackend();
  for (const provider of PROVIDERS) {
    const created = engine.createProvider({ provider, apiKey: 'not-a-real-key', model: null, ollamaUrl: null }, backend, {});
    assert.equal(typeof created.analyzeCode, 'function', provider);
  }
});

test('a chosen model and Ollama URL are handed to the backend', () => {
  const env = {};
  engine.applyProviderEnv({ provider: 'OLLAMA', model: 'llama3.1:8b', ollamaUrl: 'http://gpu-box:11434/v1' }, env);
  assert.deepEqual(env, { OLLAMA_MODEL: 'llama3.1:8b', OLLAMA_BASE_URL: 'http://gpu-box:11434/v1' });
  assert.equal(engine.modelLabel({ provider: 'OLLAMA', model: 'llama3.1:8b' }, env), 'llama3.1:8b');
});

test('a cloud provider without a key is refused before any request', () => {
  assert.throws(() => engine.createProvider({ provider: 'CLAUDE', apiKey: null }, engine.loadBackend(), {}), /No API key for CLAUDE/);
});

test('a missing build explains how to build it', () => {
  assert.throws(() => engine.loadBackend({ PULLPILOT_BACKEND_DIST: '/nonexistent/dist' }), /Reinstall the CLI package.*npm run cli:build/);
});
