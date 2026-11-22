import { AiRequestError } from '../ai/ai-request-policy';

/** Operator-controlled. Repository files, comments and model output cannot enable chat. */
export function chatEnabled(env = process.env): boolean {
  const value = env.REVIEW_CHAT_ENABLED;
  if (value !== undefined && value !== 'true' && value !== 'false') throw new AiRequestError('ai-invalid-configuration');
  return value !== 'false';
}

function boundedInteger(env: NodeJS.ProcessEnv, name: string, fallback: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new AiRequestError('ai-invalid-configuration');
  return value;
}

/** Replies accepted per rolling-day window. Invalid values fail like REVIEW_CHAT_ENABLED. */
export function chatLimits(env = process.env) {
  return {
    perPullRequest: boundedInteger(env, 'REVIEW_CHAT_MAX_REPLIES_PER_PR', 20, 1000),
    perRepository: boundedInteger(env, 'REVIEW_CHAT_MAX_REPLIES_PER_REPO', 100, 10000),
  };
}

/** Rate-limit window. Fixed day buckets keep the counters to two Redis keys per request. */
export const CHAT_WINDOW_SECONDS = 24 * 60 * 60;
/** How long a comment ID is remembered, so a redelivered webhook is never answered twice. */
export const CHAT_IDEMPOTENCY_SECONDS = 30 * 24 * 60 * 60;
/** Fixed per-reply caps on model use: with read-only tools at most 3 requests and 6 tool calls. */
export const CHAT_MAX_MODEL_REQUESTS = 3;
export const CHAT_MAX_TOOL_CALLS = 6;
export const CHAT_MAX_TOOL_OUTPUT_BYTES = 16_000;
/** Wall-clock limit for one answer, including tool reads. */
export const CHAT_ANSWER_TIMEOUT_MS = 150_000;

/**
 * Names the bot answers to: `@pullpilot`, plus the GitHub App slug when it differs.
 * Only operator configuration can add a name.
 */
export function chatHandles(env = process.env): string[] {
  const handles = new Set(['pullpilot']);
  const slug = env.GITHUB_APP_SLUG?.trim().toLowerCase();
  if (slug && /^[a-z0-9](?:[a-z0-9-]{0,38})$/.test(slug)) handles.add(slug);
  return [...handles];
}
