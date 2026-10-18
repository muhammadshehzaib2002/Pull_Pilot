import { AiRequestError, MAX_AI_PROMPT_BYTES } from './ai-request-policy';

/** Deployment settings, not repository-controlled rules. Bytes are not tokens. */
export function promptByteLimit(provider: string): number {
  let limit = MAX_AI_PROMPT_BYTES;
  for (const name of ['AI_MAX_PROMPT_BYTES', `${provider.toUpperCase()}_MAX_PROMPT_BYTES`]) {
    const raw = process.env[name];
    if (raw === undefined) continue;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1024 || value > MAX_AI_PROMPT_BYTES) {
      throw new AiRequestError('ai-prompt-too-large');
    }
    limit = Math.min(limit, value);
  }
  return limit;
}

export function assertProviderPromptBudget(provider: string, ...parts: string[]): void {
  // Two bytes also cover Gemini's separator between system and user messages.
  if (parts.reduce((sum, part) => sum + Buffer.byteLength(part, 'utf8'), 2) > promptByteLimit(provider)) {
    throw new AiRequestError('ai-prompt-too-large');
  }
}
