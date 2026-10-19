/** Normalize GitHub primary/secondary throttling without exposing response data. */
export function githubRateLimitRetryAt(error: unknown, now = Date.now()): number | undefined {
  const raw = error as { status?: number; retryAt?: number; message?: string;
    response?: { status?: number; headers?: Record<string, string | number>; data?: { message?: string } } } | null;
  if (typeof raw?.retryAt === 'number' && Number.isFinite(raw.retryAt)) return Math.max(now + 1000, raw.retryAt);
  const status = raw?.status ?? raw?.response?.status;
  const headers = raw?.response?.headers ?? {};
  const header = (name: string) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  const after = header('retry-after');
  const limited = status === 429 || ((status === 403 || status === 422) &&
    (String(header('x-ratelimit-remaining')) === '0' || after !== undefined ||
      /rate limit|spam|abuse|too quickly/i.test(raw?.response?.data?.message ?? raw?.message ?? '')));
  if (!limited) return undefined;
  const seconds = after === undefined || String(after).trim() === '' ? NaN : Number(after);
  const afterTime = Number.isFinite(seconds) && seconds >= 0 ? now + seconds * 1000
    : typeof after === 'string' ? Date.parse(after) : NaN;
  const reset = Number(header('x-ratelimit-reset')) * 1000;
  return Math.max(now + 60_000, Number.isFinite(afterTime) ? afterTime : 0, Number.isFinite(reset) ? reset + 1000 : 0);
}

export class GitHubRateLimitError extends Error {
  constructor(public readonly retryAt: number) {
    super('GitHub rate limit reached; review will resume after the requested wait.');
    this.name = 'GitHubRateLimitError';
  }
}

/** Preserve normal exponential retries while honoring GitHub's retry time. */
export function reviewBackoff(attemptsMade: number, _type?: string, error?: Error) {
  const retryAt = githubRateLimitRetryAt(error);
  return Math.max(1000 * 2 ** Math.max(0, attemptsMade - 1), typeof retryAt === 'number' && Number.isFinite(retryAt) ? retryAt - Date.now() : 0);
}
