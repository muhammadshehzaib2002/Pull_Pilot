import type { Request, Response, RequestHandler } from 'express';

export const VAULT_WRITE_LIMIT = 5;
export const VAULT_WRITE_WINDOW_MS = 60_000;
export const VAULT_WRITE_MAX_USERS = 5000;
type Bucket = { resetAt: number; count: number; active: boolean };
type SaveVault = (req: Request, res: Response) => Promise<unknown>;

/** Per-process admission protects the same process's shared encryption pool. */
export function limitVaultWrites(save: SaveVault): RequestHandler {
  const buckets = new Map<string, Bucket>();
  return async (req, res) => {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized: missing credentials' });
    const now = Date.now();
    let bucket = buckets.get(userId);
    // Keep this guard even when a window expires or the client closes its
    // socket: the previous save can still be doing expensive crypto work.
    if (bucket?.active) {
      return res.status(429).set('Retry-After', '1')
        .json({ error: 'An API key save is already in progress. Please retry shortly.' });
    }
    if (!bucket || now >= bucket.resetAt) {
      if (!bucket && buckets.size >= VAULT_WRITE_MAX_USERS) {
        for (const [key, candidate] of buckets) {
          if (!candidate.active && now >= candidate.resetAt) buckets.delete(key);
        }
        if (buckets.size >= VAULT_WRITE_MAX_USERS) {
          return res.status(503).set('Retry-After', '60')
            .json({ error: 'Key saving is temporarily busy. Please retry shortly.' });
        }
      }
      bucket = { resetAt: now + VAULT_WRITE_WINDOW_MS, count: 0, active: false };
      buckets.set(userId, bucket);
    }
    if (bucket.count >= VAULT_WRITE_LIMIT) {
      return res.status(429).set('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))))
        .json({ error: 'Too many API key save attempts. Please retry shortly.' });
    }
    bucket.count++;
    bucket.active = true;
    try {
      return await save(req, res);
    } finally {
      bucket.active = false;
    }
  };
}
