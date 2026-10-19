import express, { type Application, type Request, type RequestHandler } from 'express';
import { verifyGitHubWebhookHeaders, verifyGitHubWebhook } from './github-verify.middleware';

// Keep this allowance aligned with nginx's client_max_body_size 25m.
export const GITHUB_WEBHOOK_BODY_LIMIT = 25 * 1024 * 1024;
export const API_BODY_LIMIT = 100 * 1024;
// Share one body budget across requests; two maximum-sized deliveries can fit.
export const GITHUB_WEBHOOK_BODY_BUDGET = 2 * GITHUB_WEBHOOK_BODY_LIMIT;
const MIN_WEBHOOK_RESERVATION = 64 * 1024;

function captureRawBody(req: Request, _res: unknown, buffer: Buffer) {
  // Preserve billing's existing signature verification over the exact bytes.
  req.rawBody = buffer;
}

export function installRequestBodyParsers(app: Application) {
  app.use(express.json({ limit: API_BODY_LIMIT, verify: captureRawBody }));
}

/** Hold a slot until the response finishes, including aborted/failed reads. */
function limitWebhookBodies(): RequestHandler {
  let reservedBytes = 0;
  return (req, res, next) => {
    // Chunked/unknown lengths reserve the full allowance. A known length is
    // also enforced by Node/raw-body, so small ordinary deliveries can coexist.
    const length = Number(req.headers['content-length']);
    const reservation = Number.isSafeInteger(length) && length >= 0
      ? Math.min(GITHUB_WEBHOOK_BODY_LIMIT, Math.max(MIN_WEBHOOK_RESERVATION, length))
      : GITHUB_WEBHOOK_BODY_LIMIT;
    if (reservedBytes + reservation > GITHUB_WEBHOOK_BODY_BUDGET) {
      res.setHeader('Retry-After', '1');
      res.status(503).json({ message: 'Webhook receiver busy. Please retry.' });
      return;
    }
    reservedBytes += reservation;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      reservedBytes -= reservation;
      res.off('finish', release);
      res.off('close', release);
    };
    res.once('finish', release);
    res.once('close', release);
    next();
  };
}

/** Mount on the GitHub route BEFORE the application's general JSON parser. */
export function githubWebhookBodyHandlers(): RequestHandler[] {
  return [
    verifyGitHubWebhookHeaders,
    limitWebhookBodies(),
    // Never inflate untrusted input. Authenticate the bounded wire bytes first.
    express.raw({ type: 'application/json', limit: GITHUB_WEBHOOK_BODY_LIMIT, inflate: false }),
    (req, _res, next) => {
      req.rawBody = req.body;
      next();
    },
    verifyGitHubWebhook,
    (req, _res, next) => {
      try {
        const text = req.rawBody?.toString('utf8') ?? '';
        // Match express.json's object/array-only contract. JSON syntax errors
        // reach the safe error handler without retaining the rejected body.
        if (!/^[\x20\x09\x0a\x0d]*[\[{]/.test(text)) throw new Error('Invalid JSON body');
        req.body = JSON.parse(text);
        req.rawBody = undefined;
      } catch {
        req.body = undefined;
        req.rawBody = undefined;
        next(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
        return;
      }
      next();
    },
  ];
}
