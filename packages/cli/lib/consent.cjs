'use strict';

const config = require('./config.cjs');

/** Where the diff goes: the provider's hosted API, or the user's own Ollama server. */
function destination(settings) {
  return settings.provider === 'OLLAMA' ? `your Ollama server${settings.ollamaUrl ? ` (${settings.ollamaUrl})` : ''}` : `${settings.provider}'s hosted API`;
}

function notice(settings) {
  return `Pull Pilot sends your changed code (secret files skipped, secret-like values redacted) to ${destination(settings)} for review. `
    + 'Run with --yes once to allow this and remember it.';
}

const granted = (settings, env) => config.readConfig(env).consent?.[settings.provider] === true;

function grant(settings, env) {
  const saved = config.readConfig(env);
  config.writeConfig({ ...saved, consent: { ...(saved.consent || {}), [settings.provider]: true } }, env);
}

function revoke(settings, env) {
  const saved = config.readConfig(env);
  if (saved.consent) { delete saved.consent[settings.provider]; config.writeConfig(saved, env); }
}

const noticed = (settings, env) => Boolean(config.readConfig(env).consent?.[settings.provider]);

/** Remembers that the notice was shown, without granting anything. */
function markNoticed(settings, env) {
  const saved = config.readConfig(env);
  if (saved.consent?.[settings.provider]) return;
  config.writeConfig({ ...saved, consent: { ...(saved.consent || {}), [settings.provider]: 'noticed' } }, env);
}

module.exports = { destination, notice, granted, noticed, markNoticed, grant, revoke };
