export const MAX_REVIEW_DIFF_BYTES = 64 * 1024;
export const MAX_REVIEW_FILES = 100;
export const MAX_AI_PROMPT_BYTES = 96 * 1024;
export const MAX_AI_OUTPUT_TOKENS = 8192;
export const MAX_AI_FINDINGS = 10;

const messages = {
  'ai-finding-verification-incomplete': 'Some candidate findings could not be verified from the supplied source. No clean review was recorded and unverified findings were not published. Inspect coverage and supply the missing callers or contracts before reviewing again.',
  'ai-tools-unsupported': 'The selected model or endpoint does not support the investigation tool protocol. Select a tool-capable model, or explicitly disable investigation for an ordinary review. No investigation was claimed.',
  'ai-investigation-incomplete': 'The AI investigation stopped without a complete final review. No clean review was recorded. Check review coverage before retrying manually.',
  'ai-review-group-limit': 'This change needs more AI review groups than the configured limit. No groups were dispatched. Split the PR or ask the deployment administrator to adjust REVIEW_MAX_GROUPS.',
  'ai-invalid-configuration': 'The AI provider endpoint is misconfigured. Each provider requires its own endpoint settings and credentials. Contact the deployment administrator before starting another review.',
  'ai-review-too-large': 'This review exceeds 64 KiB of diff or 100 changed files. Split the change into smaller PRs before reviewing.',
  'ai-prompt-too-large': 'The AI request exceeds its configured byte budget, or the deployment prompt-budget setting is invalid. Split the PR or check the provider prompt budget before reviewing; mandatory code and rules were not truncated.',
  'ai-invalid-key': 'The AI API key is invalid or expired. Update it in API Key Vault (/vault), then start a new review.',
  'ai-access-denied': 'The AI provider denied access. Check your API key permissions and selected model, then start a new review.',
  'ai-billing-required': 'The AI provider requires billing or available credits. Check your provider account before starting another review.',
  'ai-invalid-request': 'The AI provider rejected this request. Check the selected model and split the PR or reduce its context before retrying manually.',
  'ai-response-truncated': 'The AI answer was cut off at its output/context limit. No complete AI review was produced. Automatic retries stopped to avoid repeating AI charges; split the PR before reviewing again.',
  'ai-response-blocked': 'The AI provider could not complete this review because its response was blocked. Automatic retries stopped.',
  'ai-invalid-response': 'The AI review returned invalid JSON or an empty/invalid response. Automatic retries stopped to avoid repeating AI charges; review the change before retrying manually.',
  'ai-rate-limited': 'The AI provider rate limit was reached. The review can retry after backoff.',
  'ai-provider-unavailable': 'The AI provider is temporarily unavailable. The review can retry after backoff.',
  'ai-request-unconfirmed': 'The AI request failed without a confirmed result. Automatic retries stopped to avoid possible repeated AI charges; check your provider before retrying manually.',
  'ai-group-timeout': 'The AI did not answer for this review group within its time limit. It was not retried, to avoid repeating AI charges. Split the PR or ask the deployment administrator to adjust REVIEW_GROUP_TIMEOUT_MS.',
} as const;
export type AiFailureReason = keyof typeof messages;
export type ReviewValidationCode = 'parse-json' | 'response-envelope' | 'finding-shape' | 'schema' |
  'evidence-shape' | 'evidence-text' | 'reference-shape' | 'reference-not-supplied' | 'reference-not-changed' | 'verification-shape';

/** Contains fixed user-safe metadata, never an upstream body, key or raw cause. */
export class AiRequestError extends Error {
  readonly retryable: boolean;
  constructor(public readonly reason: AiFailureReason, public readonly provider = 'AI', public readonly status?: number,
    public readonly validationCode?: ReviewValidationCode) {
    const prefix = provider === 'OpenAI' ? 'OpenAI Request Failed' : `${provider} API request failed`;
    super(`${prefix}: ${messages[reason]}`);
    this.name = 'AiRequestError';
    this.retryable = reason === 'ai-rate-limited' || reason === 'ai-provider-unavailable';
  }
}

export function assertReviewSize(diff: string): void {
  if (Buffer.byteLength(diff, 'utf8') > MAX_REVIEW_DIFF_BYTES ||
      (diff.match(/^diff --git /gm)?.length ?? 0) > MAX_REVIEW_FILES) {
    throw new AiRequestError('ai-review-too-large');
  }
}

export function assertAiPromptBudget(...parts: string[]): void {
  if (parts.reduce((sum, part) => sum + Buffer.byteLength(part, 'utf8'), 0) > MAX_AI_PROMPT_BYTES) {
    throw new AiRequestError('ai-prompt-too-large');
  }
}

export function parseAiJson(text: string): unknown {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text, 'utf8') > 128 * 1024) {
      throw new AiRequestError('ai-invalid-response', 'AI', undefined, 'parse-json');
  }
  try { return JSON.parse(text); }
  catch { throw new AiRequestError('ai-invalid-response', 'AI', undefined, 'parse-json'); }
}

/** Check the termination signal even when the partial text happens to be JSON. */
export function assertAiCompletion(provider: string, reason: string | null | undefined): void {
  if (['max_tokens', 'model_context_window_exceeded', 'length', 'MAX_TOKENS'].includes(reason ?? '')) {
    throw new AiRequestError('ai-response-truncated', provider);
  }
  const completed = provider === 'Claude' ? ['end_turn'] : provider === 'Gemini' ? ['STOP'] : ['stop'];
  if (reason && !completed.includes(reason)) throw new AiRequestError('ai-response-blocked', provider);
}

export function normalizeAiError(provider: string, error: unknown): AiRequestError {
  if (error instanceof AiRequestError) return error.provider === 'AI'
    ? new AiRequestError(error.reason, provider, error.status, error.validationCode) : error;
  const raw = error as any;
  const statusValue = raw?.status ?? raw?.statusCode ?? raw?.response?.status;
  const status = Number.isInteger(statusValue) ? statusValue : undefined;
  // SDK-specific structured codes only. Never inspect or echo arbitrary text
  // that can contain source citations, HTTP headers, URLs or customer keys.
  const codes = [raw?.code, raw?.error?.code, raw?.error?.type,
    ...(Array.isArray(raw?.errorDetails) ? raw.errorDetails.map((detail: any) => detail?.reason) : [])];
  if (status === 401 || codes.some(code => ['API_KEY_INVALID', 'API_KEY_EXPIRED', 'invalid_api_key', 'authentication_error'].includes(code))) {
    return new AiRequestError('ai-invalid-key', provider, status);
  }
  if (status === 403) return new AiRequestError('ai-access-denied', provider, status);
  if (status === 402 || codes.some(code => ['insufficient_quota', 'billing_error', 'credit_balance_too_low'].includes(code))) {
    return new AiRequestError('ai-billing-required', provider, status);
  }
  if (status === 429) return new AiRequestError('ai-rate-limited', provider, status);
  if (status !== undefined && status >= 500 && status <= 599) return new AiRequestError('ai-provider-unavailable', provider, status);
  if (status !== undefined && status >= 400 && status <= 499) return new AiRequestError('ai-invalid-request', provider, status);
  return new AiRequestError('ai-request-unconfirmed', provider, status);
}

export function throwAiError(provider: string, error: unknown): never {
  const safe = normalizeAiError(provider, error);
  console.error(`${provider} provider request failed`, { reason: safe.reason, status: safe.status, retryable: safe.retryable });
  throw safe;
}
