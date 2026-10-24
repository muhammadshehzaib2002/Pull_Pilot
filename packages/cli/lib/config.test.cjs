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
  assert.deepEqual(config.readConfig(env), { provider: 'CLAUDE', api_key: 'sk-test-0123456789' });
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
