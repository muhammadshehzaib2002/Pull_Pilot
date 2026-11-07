'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROVIDERS = ['OPENAI', 'GEMINI', 'CLAUDE', 'GROK', 'GROQ', 'DEEPSEEK', 'OLLAMA'];
const KEYS = ['provider', 'api_key', 'model', 'ollama_url'];

/** Provider-native key variables; Ollama never borrows the generic cloud key. */
const KEY_ENV = {
  OPENAI: ['OPENAI_API_KEY'], GEMINI: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], CLAUDE: ['ANTHROPIC_API_KEY'],
  GROK: ['XAI_API_KEY', 'GROK_API_KEY'], GROQ: ['GROQ_API_KEY'], DEEPSEEK: ['DEEPSEEK_API_KEY'], OLLAMA: ['OLLAMA_API_KEY'],
};

/** Backend variable that sets each provider's model. */
const MODEL_ENV = {
  OPENAI: 'OPENAI_MODEL', GEMINI: 'GEMINI_MODEL', CLAUDE: 'CLAUDE_MODEL', GROK: 'GROK_MODEL',
  GROQ: 'GROQ_MODEL', DEEPSEEK: 'DEEPSEEK_MODEL', OLLAMA: 'OLLAMA_MODEL',
};

class ConfigError extends Error {}

function configDir(env = process.env) {
  return env.PULLPILOT_CONFIG_DIR || path.join(os.homedir(), '.pullpilot');
}

function configPath(env = process.env) {
  return path.join(configDir(env), 'config.json');
}

function readConfig(env = process.env) {
  const file = configPath(env);
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new ConfigError(`Config file is not valid JSON: ${file}`);
  }
}

/** Writes owner-only (0600) via a temp file and rename, so a crash never leaves half a key. */
function writeConfig(config, env = process.env) {
  const dir = configDir(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = configPath(env);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
  fs.chmodSync(file, 0o600);
}

function validateValue(key, value) {
  if (!KEYS.includes(key)) throw new ConfigError(`Unknown key "${key}". Use one of: ${KEYS.join(', ')}.`);
  if (typeof value !== 'string' || !value.trim()) throw new ConfigError(`${key} cannot be empty.`);
  if (key === 'provider') {
    const upper = value.trim().toUpperCase();
    if (!PROVIDERS.includes(upper)) throw new ConfigError(`Unknown provider "${value}". Use one of: ${PROVIDERS.join(', ')}.`);
    return upper;
  }
  if (key === 'ollama_url' && !/^https?:\/\/\S+$/.test(value.trim())) throw new ConfigError('ollama_url must start with http:// or https://');
  return value.trim();
}

function setValue(key, value, env = process.env) {
  const config = readConfig(env);
  const validated = validateValue(key, value);
  if (key === 'api_key') {
    const provider = selectedProvider(config, env);
    if (!provider) throw new ConfigError('Select a provider before saving its key: pullpilot config set provider <provider>');
    config.api_key_provider = provider;
  }
  if (key === 'provider' && config.api_key_provider !== validated) {
    delete config.api_key;
    delete config.api_key_provider;
  }
  config[key] = validated;
  if (key === 'model' && config.provider && MODEL_ENV[config.provider] === null) {
    throw new ConfigError(`${config.provider} uses a fixed model in Pull Pilot; a model cannot be set for it.`);
  }
  writeConfig(config, env);
  return config[key];
}

function unsetValue(key, env = process.env) {
  if (!KEYS.includes(key)) throw new ConfigError(`Unknown key "${key}". Use one of: ${KEYS.join(', ')}.`);
  const config = readConfig(env);
  delete config[key];
  if (key === 'api_key' || key === 'provider') delete config.api_key_provider;
  if (key === 'provider') delete config.api_key;
  writeConfig(config, env);
}

function mask(secret) {
  if (!secret) return '(not set)';
  return secret.length <= 8 ? '****' : `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

function selectedProvider(saved, env) {
  const provider = (env.PULLPILOT_PROVIDER || saved.provider || '').toUpperCase() || null;
  if (provider && !PROVIDERS.includes(provider)) throw new ConfigError(`Unknown provider "${provider}".`);
  return provider;
}

/** Saved keys require an explicit matching provider binding, including after env overrides. */
function resolveSettings(env = process.env) {
  const saved = readConfig(env);
  const provider = selectedProvider(saved, env);
  let apiKey = provider && provider !== 'OLLAMA' ? env.PULLPILOT_API_KEY || null : null;
  let keySource = apiKey ? 'PULLPILOT_API_KEY' : null;
  if (!apiKey && provider) {
    const name = (KEY_ENV[provider] || []).find(variable => env[variable]);
    if (name) { apiKey = env[name]; keySource = name; }
  }
  // Legacy unbound keys are never inferred from saved.provider: it may already
  // have been changed by an older CLI. Re-saving is the only safe migration.
  if (!apiKey && provider && saved.api_key_provider === provider && typeof saved.api_key === 'string' && saved.api_key) {
    apiKey = saved.api_key; keySource = 'config file';
  }
  return {
    provider,
    apiKey,
    keySource,
    model: env.PULLPILOT_MODEL || saved.model || null,
    ollamaUrl: env.PULLPILOT_OLLAMA_URL || saved.ollama_url || null,
  };
}

module.exports = {
  PROVIDERS, KEYS, KEY_ENV, MODEL_ENV, ConfigError,
  configDir, configPath, readConfig, writeConfig, setValue, unsetValue, mask, resolveSettings,
};
