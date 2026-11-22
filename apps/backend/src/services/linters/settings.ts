import { join, resolve } from 'node:path';
import { AiRequestError } from '../ai/ai-request-policy';
import type { LinterExecutor } from './types';
import { createLocalExecutor } from './executor';
import { createRemoteExecutor } from './remote-executor';
import { DEFAULT_LINTER_BUDGET_MS } from './run-linters';

/** Operator-controlled; repository files and model output cannot enable or disable the whole pass. */
export function lintersEnabled(env = process.env): boolean {
  const value = env.REVIEW_LINTERS_ENABLED;
  if (value !== undefined && value !== 'true' && value !== 'false') throw new AiRequestError('ai-invalid-configuration');
  return value !== 'false';
}

/** Bundled tool configs: the runner image sets LINTER_CONFIG_DIR; a checkout or the CLI uses linters/configs. */
export function linterConfigDir(env = process.env): string {
  return env.LINTER_CONFIG_DIR || resolve(__dirname, '../../../linters/configs');
}

export function linterBudgetMs(env = process.env): number {
  const value = Number(env.LINTERS_TOTAL_TIMEOUT_MS);
  return Number.isSafeInteger(value) && value >= 10_000 && value <= 900_000 ? value : DEFAULT_LINTER_BUDGET_MS;
}

/**
 * The hosted worker sends runs to the isolated linter-runner when
 * LINTER_RUNNER_URL is set (production). Without it tools run locally from
 * PATH — the default backend image installs none, so they report NOT_INSTALLED.
 */
export function createLinterExecutor(env = process.env): LinterExecutor {
  if (env.LINTER_RUNNER_URL) return createRemoteExecutor({ url: env.LINTER_RUNNER_URL, token: env.LINTER_RUNNER_TOKEN || undefined });
  return createLocalExecutor({ configDir: linterConfigDir(env), prlimit: env.LINTER_PRLIMIT === 'true',
    ...(env.LINTER_TMP_DIR ? { tmpRoot: join(env.LINTER_TMP_DIR) } : {}) });
}
