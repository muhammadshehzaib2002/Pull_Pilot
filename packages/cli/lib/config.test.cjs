'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const config = require('./config.cjs');
const { tempConfigDir } = require('./fixtures.cjs');

test('saved settings are owner-only and round-trip', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  assert.equal(config.setValue('provider', 'claude', env), 'CLAUDE');
  config.setValue('api_key', '  sk-test-0123456789  ', env);
  assert.deepEqual(config.readConfig(env), { provider: 'CLAUDE', api_key: 'sk-test-0123456789', api_key_provider: 'CLAUDE' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(config.configPath(env)).mode & 0o777, 0o600);
});

test('invalid keys, providers and URLs are refused without writing', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  assert.throws(() => config.setValue('colour', 'x', env), /Unknown key/);
  assert.throws(() => config.setValue('provider', 'bard', env), /Unknown provider/);
  assert.throws(() => config.setValue('api_key', '   ', env), /cannot be empty/);
  assert.throws(() => config.setValue('ollama_url', 'file:///etc/passwd', env), /must start with http/);
  assert.equal(fs.existsSync(config.configPath(env)), false);
});

test('an OpenAI Responses model can be selected for API review', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  config.setValue('provider', 'OPENAI', env);
  assert.equal(config.setValue('model', 'configured-codex-model', env), 'configured-codex-model');
  assert.equal(config.resolveSettings(env).model, 'configured-codex-model');
  assert.equal(config.readConfig(env).model, 'configured-codex-model');
});

test('environment overrides the file, PULLPILOT_API_KEY first', t => {
  const dir = tempConfigDir(t);
  config.setValue('provider', 'CLAUDE', { PULLPILOT_CONFIG_DIR: dir });
  config.setValue('api_key', 'from-file-123456', { PULLPILOT_CONFIG_DIR: dir });
  const base = { PULLPILOT_CONFIG_DIR: dir };
  assert.equal(config.resolveSettings(base).keySource, 'config file');
  assert.equal(config.resolveSettings({ ...base, ANTHROPIC_API_KEY: 'native' }).apiKey, 'native');
  const both = config.resolveSettings({ ...base, ANTHROPIC_API_KEY: 'native', PULLPILOT_API_KEY: 'explicit' });
  assert.equal(both.apiKey, 'explicit');
  assert.equal(both.keySource, 'PULLPILOT_API_KEY');
  assert.equal(config.resolveSettings({ ...base, PULLPILOT_PROVIDER: 'gemini' }).provider, 'GEMINI');
});

test('saving a key requires a selected provider without writing an unbound secret', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  assert.throws(() => config.setValue('api_key', 'dummy-unbound-key', env), /Select a provider/);
  assert.equal(fs.existsSync(config.configPath(env)), false);
});

for (const provider of config.PROVIDERS.filter(name => name !== 'OPENAI')) {
  test(`changing the saved provider from OPENAI to ${provider} clears its key`, t => {
    const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
    config.setValue('provider', 'OPENAI', env);
    config.setValue('api_key', 'dummy-openai-secret', env);
    config.setValue('provider', provider, env);
    assert.equal(config.resolveSettings(env).apiKey, null);
    assert.equal(config.resolveSettings(env).keySource, null);
    assert.equal(config.readConfig(env).api_key, undefined);
    assert.equal(config.readConfig(env).api_key_provider, undefined);
    config.setValue('provider', 'OPENAI', env);
    assert.equal(config.resolveSettings(env).apiKey, null);
  });

  test(`overriding OPENAI with ${provider} never borrows its saved key`, t => {
    const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
    config.setValue('provider', 'OPENAI', env);
    config.setValue('api_key', 'dummy-openai-secret', env);
    const overridden = config.resolveSettings({ ...env, PULLPILOT_PROVIDER: provider.toLowerCase(), OPENAI_API_KEY: 'dummy-native-openai' });
    assert.equal(overridden.provider, provider);
    assert.equal(overridden.apiKey, null);
    assert.equal(overridden.keySource, null);
    // An environment override does not change the saved provider or its binding.
    assert.equal(config.resolveSettings(env).apiKey, 'dummy-openai-secret');
  });
}

test('reselecting the same provider preserves its bound key', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  config.setValue('provider', 'OPENAI', env);
  config.setValue('api_key', 'dummy-openai-secret', env);
  config.setValue('provider', 'openai', env);
  assert.equal(config.resolveSettings(env).apiKey, 'dummy-openai-secret');
});

test('keys saved under an environment provider override bind to the effective provider', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  config.setValue('provider', 'OPENAI', env);
  const overridden = { ...env, PULLPILOT_PROVIDER: 'groq' };
  config.setValue('api_key', 'dummy-groq-secret', overridden);
  assert.equal(config.resolveSettings(overridden).apiKey, 'dummy-groq-secret');
  assert.equal(config.readConfig(env).api_key_provider, 'GROQ');
  assert.equal(config.resolveSettings(env).apiKey, null);
});

test('legacy unbound keys are ignored for every provider until explicitly re-saved', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  fs.writeFileSync(config.configPath(env), JSON.stringify({ provider: 'OPENAI', api_key: 'dummy-legacy-secret' }));
  for (const provider of config.PROVIDERS) {
    const settings = config.resolveSettings({ ...env, PULLPILOT_PROVIDER: provider });
    assert.equal(settings.apiKey, null, provider);
    assert.equal(settings.keySource, null, provider);
  }
  config.setValue('model', 'example-model', env);
  assert.equal(config.resolveSettings(env).apiKey, null, 'an unrelated setting must not migrate the key');
  config.setValue('api_key', 'dummy-new-openai-secret', env);
  assert.equal(config.resolveSettings(env).apiKey, 'dummy-new-openai-secret');
});

test('selecting a provider never infers ownership of a legacy unbound key', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  fs.writeFileSync(config.configPath(env), JSON.stringify({ provider: 'GROQ', api_key: 'dummy-possibly-openai-secret' }));
  config.setValue('provider', 'GROQ', env);
  assert.equal(config.readConfig(env).api_key, undefined);
  assert.equal(config.resolveSettings(env).apiKey, null);
});

test('unsetting a key or provider removes its binding and secret', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  for (const key of ['api_key', 'provider']) {
    config.setValue('provider', 'OPENAI', env);
    config.setValue('api_key', 'dummy-openai-secret', env);
    config.unsetValue(key, env);
    assert.equal(config.readConfig(env).api_key, undefined);
    assert.equal(config.readConfig(env).api_key_provider, undefined);
    assert.equal(config.resolveSettings(env).apiKey, null);
  }
});

test('Ollama ignores generic and cloud-provider environment keys', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'OLLAMA',
    PULLPILOT_API_KEY: 'dummy-generic-cloud-secret', OPENAI_API_KEY: 'dummy-openai-secret', GROQ_API_KEY: 'dummy-groq-secret' };
  assert.equal(config.resolveSettings(env).apiKey, null);
  assert.equal(config.resolveSettings(env).keySource, null);
});

test('authenticated Ollama endpoints only receive an explicitly scoped credential', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'OLLAMA', PULLPILOT_API_KEY: 'dummy-cloud-secret' };
  config.setValue('api_key', 'dummy-ollama-secret', env);
  assert.equal(config.resolveSettings(env).apiKey, 'dummy-ollama-secret');
  const native = config.resolveSettings({ ...env, OLLAMA_API_KEY: 'dummy-native-ollama-secret' });
  assert.equal(native.apiKey, 'dummy-native-ollama-secret');
  assert.equal(native.keySource, 'OLLAMA_API_KEY');
});

test('a provider override can use its own native key without changing the saved key', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  config.setValue('provider', 'OPENAI', env);
  config.setValue('api_key', 'dummy-openai-secret', env);
  const settings = config.resolveSettings({ ...env, PULLPILOT_PROVIDER: 'GROQ', GROQ_API_KEY: 'dummy-groq-secret' });
  assert.equal(settings.apiKey, 'dummy-groq-secret');
  assert.equal(settings.keySource, 'GROQ_API_KEY');
});

test('another provider\'s native key is never borrowed', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t), OPENAI_API_KEY: 'openai-key' };
  config.setValue('provider', 'CLAUDE', env);
  assert.equal(config.resolveSettings(env).apiKey, null);
});

test('masking never shows the middle of a key', () => {
  assert.equal(config.mask('sk-ant-abcdefghijklmnop'), 'sk-a…mnop');
  assert.equal(config.mask('short'), '****');
  assert.equal(config.mask(null), '(not set)');
});

test('a corrupt config file gives a plain error', t => {
  const env = { PULLPILOT_CONFIG_DIR: tempConfigDir(t) };
  fs.writeFileSync(config.configPath(env), '{not json');
  assert.throws(() => config.readConfig(env), /not valid JSON/);
});
