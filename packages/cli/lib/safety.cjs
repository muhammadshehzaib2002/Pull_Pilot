'use strict';

const { sensitive } = require('./scan.cjs');

/** Extra secret-file names beyond scan.sensitive (.env*, *.pem, *.key, id_rsa*, credentials*, ...). */
const EXTRA_SENSITIVE = /^(?:\.htpasswd|\.pgpass|\.my\.cnf|terraform\.tfvars|secrets?\.(?:ya?ml|json|toml)|service[-_]?account.*\.json|.*\.(?:jks|kdbx|gpg|asc|ppk))$/i;
const isSensitiveName = name => sensitive(name) || EXTRA_SENSITIVE.test(name);
const isSensitivePath = file => String(file).split('/').some(isSensitiveName);

/** Splits a unified diff into per-file chunks; the path comes from the b/ side of the header. */
function splitChunks(diff) {
  const chunks = [];
  for (const part of String(diff).split(/^(?=diff --git )/m)) {
    if (!part) continue;
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part.split('\n', 1)[0]);
    chunks.push({ path: header ? header[2] : null, text: part });
  }
  return chunks;
}

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const PRIVATE_KEY_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const TOKEN_PATTERNS = [
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]{3,}@/gi,
];
// name = "value" where the name says it is a secret and the value is long enough to be real.
const ASSIGNED_SECRET = /\b([A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|api[_-]?key|private[_-]?key|auth)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["'])([^"'\s]{8,})(["'])/gi;
const MARK = '[REDACTED]';

/** Masks secret-looking text. Line count never changes, so finding line numbers stay valid. */
function redact(diff) {
  let count = 0;
  const mask = () => { count++; return MARK; };
  let inKey = false;
  const lines = String(diff).split('\n').map(line => {
    if (inKey) {
      if (PRIVATE_KEY_END.test(line)) inKey = false;
      count++;
      return line.slice(0, 1) + MARK;
    }
    if (PRIVATE_KEY.test(line) && !PRIVATE_KEY_END.test(line)) { inKey = true; return line; }
    let out = line;
    for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, mask);
    return out.replace(ASSIGNED_SECRET, (_, head, _value, quote) => { count++; return head + MARK + quote; });
  });
  return { diff: lines.join('\n'), redactions: count };
}

/** Drops secret-file chunks. Local checks (security probes) may still read what remains; only the provider gets redacted text. */
function protect(diff) {
  const skipped = [];
  const kept = [];
  for (const chunk of splitChunks(diff)) {
    if (chunk.path && isSensitivePath(chunk.path)) skipped.push(chunk.path); else kept.push(chunk.text);
  }
  const text = kept.join('');
  return { diff: text, skipped, redactions: redact(text).redactions };
}

/** Wraps a provider so every diff it is sent is redacted first; other methods pass through. */
function guardProvider(provider) {
  return new Proxy(provider, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if ((name === 'answerPrChat' || name === 'completeJson') && typeof value === 'function') {
        // The skeptic and --prove passes send code excerpts through these methods; redact them like a diff.
        return request => value.call(target, request && typeof request === 'object'
          ? { ...request, ...(typeof request.userPrompt === 'string' ? { userPrompt: redact(request.userPrompt).diff } : {}), ...(typeof request.systemPrompt === 'string' ? { systemPrompt: redact(request.systemPrompt).diff } : {}) } : request);
      }
      if (name !== 'analyzeCode' || typeof value !== 'function') return typeof value === 'function' ? value.bind(target) : value;
      return (diff, rules, context, options) => value.call(target, redact(diff).diff, rules, typeof context === 'string' ? redact(context).diff : context,
        options && typeof options.otherChanges === 'string' ? { ...options, otherChanges: redact(options.otherChanges).diff } : options);
    },
  });
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** One visible line, or '' when nothing was withheld. */
function describe({ skipped, redactions }) {
  const parts = [];
  if (skipped.length) parts.push(`${plural(skipped.length, 'sensitive file')} skipped (${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ', ...' : ''})`);
  if (redactions) parts.push(`${plural(redactions, 'secret-like value')} redacted before sending`);
  return parts.length ? `Safety: ${parts.join('; ')}.` : '';
}

module.exports = { isSensitivePath, splitChunks, redact, protect, guardProvider, describe };
