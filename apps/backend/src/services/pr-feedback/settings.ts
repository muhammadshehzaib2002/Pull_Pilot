import { AiRequestError } from '../ai/ai-request-policy';
import type { AiPrConfig } from '../config.service';

/**
 * Operator switch for learning from reactions, review threads, plain replies
 * and later commits on pull requests. Default on. Invalid values fail the same
 * way as the other REVIEW_*_ENABLED settings, so a typo is never read as "off".
 */
export function prFeedbackEnabled(env = process.env): boolean {
  const value = env.REVIEW_PR_FEEDBACK_ENABLED;
  if (value !== undefined && value !== 'true' && value !== 'false') throw new AiRequestError('ai-invalid-configuration');
  return value !== 'false';
}

/** Same check, but never throws: for webhook scheduling and background sweeps. */
export function prFeedbackEnabledSafe(env = process.env): boolean {
  try { return prFeedbackEnabled(env); } catch { return false; }
}

/** A repository opts out with `pr_feedback: false` in .aipr.yml. */
export function repositoryAllowsPrFeedback(config: Pick<AiPrConfig, 'pr_feedback'> | null | undefined): boolean {
  return config?.pr_feedback !== false;
}
