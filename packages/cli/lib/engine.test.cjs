'use strict';

// Builds real provider objects from the compiled backend; no request is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('./engine.cjs');
const { PROVIDERS, resolveSettings, setValue } = require('./config.cjs');
const { makeRepo, run, write, tempConfigDir } = require('./fixtures.cjs');
const git = require('./git.cjs');
const delegate = require('./delegate.cjs');

test('actual Git-quoted filenames keep their identity through delegated preview, ignores and scoped diffs', t => {
  const dir = makeRepo(t, { 'src/café.ts': 'before\n', 'private/账单.ts': 'before\n', 'src/plain.ts': 'before\n' });
  run(dir, ['config', 'core.quotepath', 'true']);
  write(dir, { 'src/café.ts': 'unicodeChange();\n', 'private/账单.ts': 'privateChange();\n', 'src/plain.ts': 'plainChange();\n' });
  const collected = git.workspaceDiff(dir);
  assert.match(collected.diff, /\\303\\251/);
  const backend = engine.loadBackend();
  const aiprConfig = { ...backend('services/config.service.js').DEFAULT_AIPR_CONFIG, ignore: ['private/**'] };
  const args = { backend, collected, aiprConfig, rulesFile: null, env: {} };
  const preview = delegate.preview(args);
  assert.deepEqual(preview.files.map(file => file.path), ['src/café.ts', 'src/plain.ts']);
  assert.deepEqual(preview.ignored, ['private/账单.ts']);
  const scoped = delegate.filteredDiff({ ...args, paths: ['src/café.ts'] });
  assert.match(scoped, /unicodeChange/);
  assert.doesNotMatch(scoped, /plainChange|privateChange/);
});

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

test('a provider switch refuses the old key before loading a cloud provider', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  setValue('provider', 'OPENAI', env);
  setValue('api_key', 'dummy-openai-secret', env);
  const settings = resolveSettings({ ...env, PULLPILOT_PROVIDER: 'GROQ' });
  assert.throws(() => engine.createProvider(settings, () => {
    assert.fail('a cloud provider must not be loaded with the previous provider\'s key');
  }, env), /No API key for GROQ/);
});

test('keyless Ollama receives no cloud credential at provider construction', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_API_KEY: 'dummy-generic-cloud-secret' };
  setValue('provider', 'OPENAI', env);
  setValue('api_key', 'dummy-saved-openai-secret', env);
  const settings = resolveSettings({ ...env, PULLPILOT_PROVIDER: 'OLLAMA' });
  let received;
  const provider = engine.createProvider(settings, () => ({ OllamaProvider: class {
    constructor(apiKey) { received = apiKey; }
  } }), env);
  assert.ok(provider);
  assert.equal(received, '');
});

test('a missing build explains how to build it', () => {
  assert.throws(() => engine.loadBackend({ PULLPILOT_BACKEND_DIST: '/nonexistent/dist' }), /Reinstall the CLI package.*npm run cli:build/);
});

test('a missing provider library names the exact install command and the keyless alternative', () => {
  const { requireProviderPackages } = require('./engine.cjs');
  const missing = () => { throw new Error('not found'); };
  assert.throws(() => requireProviderPackages('CLAUDE', missing), /npm install -g @anthropic-ai\/sdk typescript[\s\S]*delegate review/);
  assert.throws(() => requireProviderPackages('GROQ', missing), /npm install -g openai typescript/);
  assert.doesNotThrow(() => requireProviderPackages('GEMINI', () => ''));
});
