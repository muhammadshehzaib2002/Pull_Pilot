import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { LinterExecutor } from './types';
import { linterById } from './registry';
import { fileMatchesTool, prepareLinterFiles, LINTER_LIMITS } from './select';

/**
 * HTTP front end of the linter-runner container. One endpoint:
 * POST /v1/run {toolId, timeoutMs, files:[{path, content}]} -> {results}.
 *
 * The request chooses a registered tool by id only; the binary and argv come
 * from this process's registry. Files are re-validated (safe names, size
 * caps, the tool's own file types) before anything is written. Concurrency
 * is bounded and excess requests are refused rather than queued without end.
 */

const MAX_BODY_BYTES = 12 * 1024 * 1024;
const MAX_TIMEOUT_MS = 300_000;

export interface RunnerServerOptions {
  executor: LinterExecutor;
  /** When set, requests must send `authorization: Bearer <token>`. */
  token?: string;
  concurrency?: number;
  maxQueued?: number;
}

function send(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function authorized(req: IncomingMessage, token?: string): boolean {
  if (!token) return true;
  const header = req.headers.authorization ?? '';
  const expected = Buffer.from(`Bearer ${token}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0, done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { done = true; resolve(null); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', () => { if (!done) { done = true; resolve(null); } });
  });
}

export function createRunnerServer(options: RunnerServerOptions): Server {
  const concurrency = options.concurrency ?? 2;
  const maxQueued = options.maxQueued ?? 8;
  let active = 0;
  const waiting: Array<() => void> = [];
  const acquire = () => new Promise<void>(resolve => {
    if (active < concurrency) { active += 1; resolve(); } else waiting.push(() => { active += 1; resolve(); });
  });
  const release = () => { active -= 1; waiting.shift()?.(); };

  return createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') { send(res, 200, { ok: true }); return; }
    if (req.method !== 'POST' || req.url !== '/v1/run') { send(res, 404, { error: 'not found' }); return; }
    if (!authorized(req, options.token)) { send(res, 401, { error: 'unauthorized' }); return; }
    if (waiting.length >= maxQueued) { send(res, 503, { error: 'busy' }); return; }
    const raw = await readBody(req);
    if (raw === null) { send(res, 413, { error: 'request too large' }); return; }
    let body: { toolId?: unknown; timeoutMs?: unknown; files?: unknown };
    try { body = JSON.parse(raw); } catch { send(res, 400, { error: 'invalid json' }); return; }
    const tool = typeof body.toolId === 'string' ? linterById(body.toolId) : undefined;
    if (!tool || !Array.isArray(body.files) || body.files.length > LINTER_LIMITS.maxFiles) { send(res, 400, { error: 'invalid request' }); return; }
    const map = new Map<string, string>();
    for (const file of body.files as Array<{ path?: unknown; content?: unknown }>) {
      if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') { send(res, 400, { error: 'invalid file' }); return; }
      map.set(file.path, file.content);
    }
    const prepared = prepareLinterFiles(map);
    const files = [...prepared.files].filter(([path, content]) => fileMatchesTool(tool, path, content));
    if (!files.length) { send(res, 400, { error: 'no applicable files' }); return; }
    const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(1000, Number.isSafeInteger(body.timeoutMs) ? Number(body.timeoutMs) : tool.timeoutMs ?? 60_000));
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    await acquire();
    try {
      const results = await options.executor({ tool, files, timeoutMs, signal: controller.signal });
      send(res, 200, { results });
    } catch {
      send(res, 500, { error: 'run failed' });
    } finally {
      release();
    }
  });
}
