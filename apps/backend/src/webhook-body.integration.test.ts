import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { request, type ClientRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import type { Request, Response } from 'express';

const { findRepos, createJob, queueAdd, accessLines } = vi.hoisted(() => ({
  findRepos: vi.fn(), createJob: vi.fn(), queueAdd: vi.fn(), accessLines: [] as string[],
}));

vi.mock('./config/prisma', () => ({ default: {
  repository: { findMany: findRepos }, analysisJob: { create: createJob },
  $transaction: async (run: any) => run({
    $queryRaw: vi.fn(async () => []),
    analysisJob: { findFirst: vi.fn(async () => null), create: createJob },
  }),
} }));
vi.mock('./config/queue', () => ({ analysisQueue: { add: queueAdd } }));
vi.mock('./services/quota.service', () => ({ QuotaService: {
  checkQuota: vi.fn(async () => ({ allowed: true })),
  reserveReview: vi.fn(async () => ({ allowed: true })),
} }));
vi.mock('./services/github-app.service', () => ({ GitHubAppService: {
  getInstallationService: vi.fn(async () => ({ findOpenPullRequestForHead: vi.fn(async () => null) })),
} }));
vi.mock('./services/repository-context-cache.service', () => ({ RepositoryContextCache: class {} }));
// Use the actual production app and webhook route/controller. Other routes do
// not participate in these tests and must not open Redis/database connections.
vi.mock('./routes/auth.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/vault.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/repository.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/rules.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/job.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/test-draft.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/billing.routes', () => ({ default: (req: Request, res: Response) => {
  res.json({ raw: req.rawBody?.toString('utf8') });
} }));
vi.mock('./routes/behavioral.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./routes/dashboard.routes', () => ({ default: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('./middlewares/access-log.middleware', async importOriginal => {
  const actual = await importOriginal<typeof import('./middlewares/access-log.middleware')>();
  return { createAccessLogger: () => actual.createAccessLogger({ write: line => { accessLines.push(line); } }) };
});

import app from './app';
import { API_BODY_LIMIT, GITHUB_WEBHOOK_BODY_LIMIT, GITHUB_WEBHOOK_BODY_BUDGET } from './middlewares/request-body.middleware';

const secret = 'test-only-webhook-signing-key';
let server: Server;
let origin: string;

beforeAll(async () => {
  vi.stubEnv('GITHUB_WEBHOOK_SECRET', secret);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => { server.once('listening', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); });
  vi.unstubAllEnvs();
});
beforeEach(() => {
  vi.clearAllMocks();
  accessLines.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  findRepos.mockResolvedValue([{ id: 'repo-1', userId: 'customer-1', installationId: null, isPrivate: true }]);
  createJob.mockResolvedValue({ id: 'job-1' });
  queueAdd.mockResolvedValue({});
});
afterEach(() => vi.restoreAllMocks());

function headers(raw: string, event = 'ping') {
  return {
    'Content-Type': 'application/json',
    'X-GitHub-Event': event,
    'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`,
  };
}

function sizedJson(size: number) {
  const empty = '{"description":""}';
  return `{"description":"${'x'.repeat(size - Buffer.byteLength(empty))}"}`;
}

describe('production GitHub webhook request parsing', () => {
  it.each(['push', 'pull_request'])('queues a signed %s payload larger than 100 KiB', async event => {
    const raw = JSON.stringify({
      action: 'opened',
      repository: { id: 123, full_name: 'customer/private-repo', private: true },
      before: 'base-sha', after: 'head-sha',
      ref: 'refs/heads/feature',
      pull_request: { number: 7, head: { sha: 'head-sha' }, base: { sha: 'base-sha' } },
      description: 'x'.repeat(250 * 1024),
      unicode: 'é',
    }).replace('é', '\\u00e9');
    const response = await fetch(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers(raw, event), body: raw });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ status: 'QUEUED', jobId: 'job-1' });
    expect(queueAdd).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({
      userId: 'customer-1', eventType: event === 'push' ? 'PUSH' : 'PULL_REQUEST',
      payloadSnapshot: { headSha: 'head-sha', baseSha: 'base-sha' },
    }), { jobId: 'job-1' });
  });

  it('accepts a correctly signed payload at the exact 25 MiB limit', async () => {
    const raw = sizedJson(GITHUB_WEBHOOK_BODY_LIMIT);
    const response = await fetch(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers(raw), body: raw });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'pong' });
  });

  it('rejects a payload one byte over the limit with safe diagnostics and an access log', async () => {
    const raw = sizedJson(GITHUB_WEBHOOK_BODY_LIMIT + 1).replace('xxx', 'key');
    const response = await fetch(`${origin}/api/webhooks/github?token=private-query`, {
      method: 'POST', headers: headers(raw), body: raw,
    });
    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body).toEqual({ error: 'Request body exceeds the allowed size limit.', code: 'PAYLOAD_TOO_LARGE', limitBytes: GITHUB_WEBHOOK_BODY_LIMIT });
    expect(console.warn).toHaveBeenCalledWith('Request body rejected: size limit exceeded', {
      status: 413, limitBytes: GITHUB_WEBHOOK_BODY_LIMIT, receivedBytes: GITHUB_WEBHOOK_BODY_LIMIT + 1,
    });
    expect(accessLines.join('')).toContain('POST /api/webhooks/github 413 ');
    expect(JSON.stringify([body, vi.mocked(console.warn).mock.calls, accessLines])).not.toContain('private-query');
    expect(findRepos).not.toHaveBeenCalled();
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('enforces the limit for chunked requests with no Content-Length', async () => {
    const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers('{}') }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode!, body }));
      });
      req.on('error', reject);
      req.write('{"description":"');
      const chunk = 'x'.repeat(1024 * 1024);
      for (let index = 0; index < 25; index++) req.write(chunk);
      req.end('"}');
    });
    expect(result.status).toBe(413);
    expect(JSON.parse(result.body)).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', limitBytes: GITHUB_WEBHOOK_BODY_LIMIT });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('rejects large payloads with invalid signatures before touching the database', async () => {
    const raw = sizedJson(200 * 1024);
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: headers(raw.replace('xxx', 'bad')), body: raw,
    });
    expect(response.status).toBe(401);
    expect(findRepos).not.toHaveBeenCalled();
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('rejects missing signatures on large payloads', async () => {
    const raw = sizedJson(200 * 1024);
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'ping' }, body: raw,
    });
    expect(response.status).toBe(401);
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('retains the 100 KiB limit on ordinary API routes', async () => {
    const response = await fetch(`${origin}/api/auth/anything`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sizedJson(API_BODY_LIMIT + 1),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', limitBytes: API_BODY_LIMIT });
  });

  it('accepts ordinary API JSON at its exact limit', async () => {
    const raw = sizedJson(API_BODY_LIMIT);
    const response = await fetch(`${origin}/api/billing/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ raw });
  });

  it('preserves exact raw bytes on the billing path for its existing signature verifier', async () => {
    const raw = '{ "description": "\\u00e9", "count": 1 }';
    const response = await fetch(`${origin}/api/billing/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ raw });
  });

  it('does not extend the allowance to other webhook paths', async () => {
    const response = await fetch(`${origin}/api/webhooks/github/anything`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sizedJson(API_BODY_LIMIT + 1),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ limitBytes: API_BODY_LIMIT });
  });

  it('returns a safe 400 for malformed JSON and logs the rejection', async () => {
    const raw = '{"password":"private-payload-secret", invalid';
    const response = await fetch(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers(raw), body: raw });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body).toEqual({ error: 'Request could not be completed. Please retry.' });
    expect(accessLines.join('')).toContain('POST /api/webhooks/github 400 ');
    expect(JSON.stringify([body, vi.mocked(console.error).mock.calls, accessLines])).not.toContain('private-payload-secret');
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('rejects compressed bodies before decompression, even with a signature header', async () => {
    const raw = sizedJson(GITHUB_WEBHOOK_BODY_LIMIT + 1);
    const compressed = gzipSync(raw);
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: { ...headers(raw), 'Content-Encoding': 'gzip' }, body: compressed,
    });
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ message: 'Compressed GitHub webhook bodies are not supported' });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('checks the signature before attempting to parse malformed JSON', async () => {
    const raw = '{"password":"private-payload-secret", invalid';
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: headers('{}'), body: raw,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: 'Forbidden: Invalid signature' });
    expect(console.error).not.toHaveBeenCalled();
    expect(findRepos).not.toHaveBeenCalled();
  });

  it.each(['gzip', 'deflate', 'br', 'gzip, br'])('rejects %s without attempting to decode it', async encoding => {
    // This is not a valid compressed stream. Trying to decode it would fail.
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: { ...headers('{}'), 'Content-Encoding': encoding }, body: 'invalid-compressed-data',
    });
    expect(response.status).toBe(415);
    expect(console.error).not.toHaveBeenCalled();
    expect(findRepos).not.toHaveBeenCalled();
  });

  it('stays responsive after twenty simultaneous compressed expansion attempts', async () => {
    const compressed = gzipSync(sizedJson(GITHUB_WEBHOOK_BODY_LIMIT));
    expect(compressed.byteLength).toBeLessThan(30 * 1024);
    const results = await Promise.all(Array.from({ length: 20 }, async () => {
      const response = await fetch(`${origin}/api/webhooks/github`, {
        method: 'POST', headers: { ...headers('{}'), 'Content-Encoding': 'gzip' }, body: compressed,
      });
      await response.text();
      return response.status;
    }));
    expect(results).toEqual(Array(20).fill(415));
    expect(findRepos).not.toHaveBeenCalled();
    expect(queueAdd).not.toHaveBeenCalled();
    const health = await fetch(`${origin}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'UP' });
    const ping = await fetch(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers('{}'), body: '{}' });
    expect(ping.status).toBe(200);
  });

  it('rejects missing or malformed signatures before reading any body bytes', async () => {
    for (const signature of [undefined, 'sha256=short', ['sha256=' + 'a'.repeat(64), 'sha256=' + 'b'.repeat(64)]]) {
      const result = await new Promise<number>((resolve, reject) => {
        const req = request(`${origin}/api/webhooks/github`, { method: 'POST', headers: {
          'Content-Type': 'application/json', 'Content-Length': String(GITHUB_WEBHOOK_BODY_LIMIT),
          ...(signature ? { 'X-Hub-Signature-256': signature } : {}),
        } }, res => { res.resume(); res.on('end', () => { resolve(res.statusCode!); req.destroy(); }); });
        req.on('error', reject);
        req.flushHeaders(); // Send no body: a parser-first handler would wait.
      });
      expect(result).toBe(401);
    }
  });

  it.each(['fixed-length', 'chunked'])('bounds concurrent %s uploads and releases budget after disconnects', async framing => {
    const held: ClientRequest[] = [];
    const serverClosed: Promise<void>[] = [];
    try {
      for (let i = 0; i < GITHUB_WEBHOOK_BODY_BUDGET / GITHUB_WEBHOOK_BODY_LIMIT; i++) {
        held.push(await new Promise<ClientRequest>((resolve, reject) => {
          const marker = `held-${i}`;
          const onRequest = (incoming: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
            if (incoming.headers['x-test-upload'] === marker) {
              server.off('request', onRequest);
              serverClosed.push(new Promise<void>(closed => { res.once('close', closed); }));
              resolve(req);
            }
          };
          server.on('request', onRequest);
          const req = request(`${origin}/api/webhooks/github`, { method: 'POST', headers: {
            ...headers('{}'), 'X-Test-Upload': marker,
            ...(framing === 'fixed-length' ? { 'Content-Length': String(GITHUB_WEBHOOK_BODY_LIMIT) } : {}),
          } });
          req.on('error', reject);
          req.write('{'); // Keep the request open with a plausible signature.
        }));
      }
      const busy = await fetch(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers('{}'), body: '{}' });
      expect(busy.status).toBe(503);
      expect(busy.headers.get('Retry-After')).toBe('1');
      await busy.text();
      held.forEach(req => req.destroy());
      await Promise.all(serverClosed);
      const response = await fetch(`${origin}/api/webhooks/github`, { method: 'POST', headers: headers('{}'), body: '{}' });
      expect(response.status).toBe(200);
      await response.text();
    } finally { held.forEach(req => req.destroy()); }
  });

  it('allows a normal burst of twenty small signed deliveries within the body budget', async () => {
    const statuses = await Promise.all(Array.from({ length: 20 }, async () => {
      const response = await fetch(`${origin}/api/webhooks/github`, {
        method: 'POST', headers: headers('{}'), body: '{}',
      });
      expect(await response.json()).toEqual({ message: 'pong' });
      return response.status;
    }));
    expect(statuses).toEqual(Array(20).fill(200));
  });

  it('fails closed in production before reading a body when the secret is missing', async () => {
    const originalSecret = process.env.GITHUB_WEBHOOK_SECRET;
    const originalNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.GITHUB_WEBHOOK_SECRET;
      process.env.NODE_ENV = 'production';
      const status = await new Promise<number>((resolve, reject) => {
        const req = request(`${origin}/api/webhooks/github`, { method: 'POST', headers: {
          ...headers('{}'), 'Content-Length': String(GITHUB_WEBHOOK_BODY_LIMIT),
        } }, res => { res.resume(); res.on('end', () => { resolve(res.statusCode!); req.destroy(); }); });
        req.on('error', reject);
        req.flushHeaders();
      });
      expect(status).toBe(500);
      expect(findRepos).not.toHaveBeenCalled();
    } finally {
      process.env.GITHUB_WEBHOOK_SECRET = originalSecret;
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('rejects a non-JSON content type before the general parser can handle it', async () => {
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: { ...headers('{}'), 'Content-Type': 'application/octet-stream' }, body: '{}',
    });
    expect(response.status).toBe(415);
    expect(findRepos).not.toHaveBeenCalled();
  });

  it('accepts an explicit identity content encoding', async () => {
    const response = await fetch(`${origin}/api/webhooks/github`, {
      method: 'POST', headers: { ...headers('{}'), 'Content-Encoding': 'identity' }, body: '{}',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'pong' });
  });
});
