import type { LinterExecutor, ToolExecResult } from './types';

/**
 * Sends a tool run to the linter-runner service (src/linter-runner.ts).
 *
 * Only the tool id and the selected files travel: the runner looks the tool
 * up in its own registry, so a compromised or buggy caller still cannot pick
 * a binary or an argument. The runner container has no network route, which
 * is the hard no-network boundary for every tool.
 */
export interface RemoteExecutorOptions {
  url: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

const STATUSES = new Set<ToolExecResult['status']>(['OK', 'MISSING', 'TIMEOUT', 'OUTPUT_LIMIT', 'SPAWN_ERROR', 'UNAVAILABLE', 'ABORTED']);
const MAX_RESPONSE_BYTES = 40 * 1024 * 1024;

export function createRemoteExecutor(options: RemoteExecutorOptions): LinterExecutor {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${options.url.replace(/\/+$/, '')}/v1/run`;
  return async request => {
    const unavailable: ToolExecResult[] = [{ status: 'UNAVAILABLE', exitCode: -1, report: '', root: '' }];
    const timeout = AbortSignal.timeout(request.timeoutMs + 15_000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', ...(options.token ? { authorization: `Bearer ${options.token}` } : {}) },
        body: JSON.stringify({ toolId: request.tool.id, timeoutMs: request.timeoutMs, files: request.files.map(([path, content]) => ({ path, content })) }),
      });
      if (!response.ok) return unavailable;
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) return [{ status: 'OUTPUT_LIMIT', exitCode: -1, report: '', root: '' }];
      const body = JSON.parse(text) as { results?: unknown };
      if (!Array.isArray(body.results) || body.results.length === 0 || body.results.length > 100) return unavailable;
      const results: ToolExecResult[] = [];
      for (const item of body.results) {
        const r = item as Partial<ToolExecResult>;
        if (!r || !STATUSES.has(r.status as ToolExecResult['status']) || typeof r.report !== 'string' ||
            typeof r.root !== 'string' || !Number.isSafeInteger(r.exitCode)) return unavailable;
        results.push({ status: r.status!, exitCode: r.exitCode!, report: r.report, root: r.root });
      }
      return results;
    } catch {
      if (request.signal?.aborted) return [{ status: 'ABORTED', exitCode: -1, report: '', root: '' }];
      return unavailable;
    }
  };
}
