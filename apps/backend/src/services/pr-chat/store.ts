import { createHash } from 'node:crypto';

/**
 * Small durable state for PR chat, kept in the existing Redis (append-only in
 * production). No comment text, prompt or answer is stored: only opaque keys and counters.
 */
export interface ChatStore {
  /** Atomically records `key`; false when it already exists. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  release(key: string): Promise<void>;
  /** Increments a counter that expires `ttlSeconds` after its first increment. */
  increment(key: string, ttlSeconds: number): Promise<number>;
}

interface RedisLike {
  set(key: string, value: string, ex: 'EX', seconds: number, nx: 'NX'): Promise<'OK' | null>;
  del(key: string): Promise<number>;
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
}

const INCREMENT = "local n = redis.call('INCR', KEYS[1]) if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return n";

export function redisChatStore(redis: RedisLike): ChatStore {
  return {
    async claim(key, ttlSeconds) { return (await redis.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK'; },
    async release(key) { await redis.del(key); },
    async increment(key, ttlSeconds) {
      const value = Number(await redis.eval(INCREMENT, 1, key, ttlSeconds));
      if (!Number.isSafeInteger(value)) throw new Error('Chat rate counter unavailable');
      return value;
    },
  };
}

const PREFIX = 'pullpilot:chat:v1';
const opaque = (...parts: (string | number)[]) => createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 40);

export const chatKeys = {
  /** Set by the webhook: one queued answer per comment, ever (within the idempotency window). */
  seen: (repositoryId: string, kind: string, commentId: string) => `${PREFIX}:seen:${opaque(repositoryId, kind, commentId)}`,
  /** Set by the worker right before posting: never two replies for one comment. */
  posted: (repositoryId: string, kind: string, commentId: string) => `${PREFIX}:posted:${opaque(repositoryId, kind, commentId)}`,
  pullRequestWindow: (repositoryId: string, prNumber: number, window: number) => `${PREFIX}:rate:pr:${opaque(repositoryId, prNumber)}:${window}`,
  repositoryWindow: (repositoryId: string, window: number) => `${PREFIX}:rate:repo:${opaque(repositoryId)}:${window}`,
};

/** An in-memory store for tests and local tooling. */
export function memoryChatStore(): ChatStore & { keys: Map<string, number> } {
  const keys = new Map<string, number>();
  return {
    keys,
    async claim(key) { if (keys.has(key)) return false; keys.set(key, 1); return true; },
    async release(key) { keys.delete(key); },
    async increment(key) { const next = (keys.get(key) ?? 0) + 1; keys.set(key, next); return next; },
  };
}
