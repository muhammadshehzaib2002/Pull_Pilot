import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { githubRateLimitRetryAt, reviewBackoff } from './review-backoff';
const now = Date.parse('2026-10-20T10:00:00Z');
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

describe('GitHub rate-limit retry timing', () => {
  it.each([403, 429])('honors Retry-After for HTTP %i', status => {
    expect(githubRateLimitRetryAt({ status, response: { headers: { 'retry-after': '120' } } })).toBe(now + 120_000);
  });
  it('honors primary reset time, with a buffer at the second boundary', () => {
    expect(githubRateLimitRetryAt({ status: 403, response: { headers: {
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now + 3600_000) / 1000),
    } } })).toBe(now + 3601_000);
  });
  it('handles case-insensitive headers and HTTP-date Retry-After', () => {
    expect(githubRateLimitRetryAt({ response: { status: 429, headers: {
      'Retry-After': new Date(now + 180_000).toUTCString(),
    } } })).toBe(now + 180_000);
  });
  it.each([undefined, '', 'invalid', '-1', 'Infinity'])('waits at least a minute for absent/malformed retry hints: %s', after => {
    expect(githubRateLimitRetryAt({ status: 429, response: { headers: { 'retry-after': after } } })).toBe(now + 60_000);
  });
  it('recognizes secondary limits without retry headers', () => {
    expect(githubRateLimitRetryAt({ status: 403, response: { data: { message: 'You exceeded a secondary rate limit.' } } })).toBe(now + 60_000);
  });
  it.each([401, 403, 404, 422, 500])('does not delay unrelated HTTP %i as a rate limit', status => {
    expect(githubRateLimitRetryAt({ status, message: 'unrelated failure' })).toBeUndefined();
  });
  it('retains exponential retries for ordinary failures and honors raw GitHub headers too', () => {
    expect(reviewBackoff(1)).toBe(1000);
    expect(reviewBackoff(2)).toBe(2000);
    expect(reviewBackoff(3)).toBe(4000);
    expect(reviewBackoff(1, 'review', Object.assign(new Error(), { status: 429 }))).toBe(60_000);
  });
});
