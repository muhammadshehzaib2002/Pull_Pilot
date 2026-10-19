import { Request, Response, NextFunction } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Exact request bytes, captured before webhook verification or JSON parsing. */
      rawBody?: Buffer;
    }
  }
}

function verificationConfig(req: Request, res: Response) {
  const signature = req.headers['x-hub-signature-256'];
  const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET;

  if (!webhookSecret) {
    // Fail CLOSED in production: an unset secret must never mean "accept everything".
    if (process.env.NODE_ENV === 'production') {
      console.error(
        '🛑 GITHUB_WEBHOOK_SECRET is not set in production. Rejecting webhook — refusing to run unverified.',
      );
      res.status(500).json({ message: 'Webhook verification not configured' });
      return null;
    }
    // Outside production only, allow an explicit dev bypass — loudly.
    console.warn('⚠️ WARN: GITHUB_WEBHOOK_SECRET not set (non-production). Skipping validation.');
    return { webhookSecret: undefined, signature: undefined };
  }

  if (!signature) {
    res.status(401).json({ message: 'Forbidden: Missing signature' });
    return null;
  }

  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) {
    res.status(401).json({ message: 'Forbidden: Invalid signature' });
    return null;
  }
  return { webhookSecret, signature };
}

/** Reject unsupported/unverifiable deliveries without reading their bodies. */
export const verifyGitHubWebhookHeaders = (req: Request, res: Response, next: NextFunction) => {
  if (!verificationConfig(req, res)) return;
  const encoding = req.headers['content-encoding'];
  if (encoding && (typeof encoding !== 'string' || encoding.trim().toLowerCase() !== 'identity')) {
    return res.status(415).json({ message: 'Compressed GitHub webhook bodies are not supported' });
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ message: 'GitHub webhooks require application/json' });
  }
  next();
};

export const verifyGitHubWebhook = (req: Request, res: Response, next: NextFunction) => {
  const config = verificationConfig(req, res);
  if (!config) return;
  const { webhookSecret, signature } = config;
  if (!webhookSecret) return next();

  // GitHub signs the exact bytes on the wire — never verify against a
  // re-serialization of the parsed body.
  if (!req.rawBody) {
    console.error(
      '🛑 rawBody missing — raw bytes must be captured before webhook verification.',
    );
    return res.status(500).json({ message: 'Webhook verification not configured' });
  }

  const hmac = createHmac('sha256', webhookSecret);
  const digest = Buffer.from('sha256=' + hmac.update(req.rawBody).digest('hex'), 'utf8');
  const checksum = Buffer.from(signature, 'utf8');

  if (checksum.length !== digest.length || !timingSafeEqual(digest, checksum)) {
    req.rawBody = undefined;
    req.body = undefined;
    return res.status(401).json({ message: 'Forbidden: Invalid signature' });
  }

  next();
};
