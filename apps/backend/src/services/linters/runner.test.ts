import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createRunnerServer } from './runner-server';
import { createRemoteExecutor } from './remote-executor';
import { linterById } from './registry';
import type { LinterExecutor, ToolExecResult } from './types';

let server: Server | undefined;
afterEach(() => new Promise<void>(resolve => { if (server) server.close(() => resolve()); else resolve(); server = undefined; }));

async function start(executor: LinterExecutor, token?: string) {
  server = createRunnerServer({ executor, token });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}
const okResult: ToolExecResult[] = [{ status: 'OK', exitCode: 0, report: '[]', root: '/tmp/aipr-lint-r/src' }];

describe('linter runner service', () => {
  it('runs the registered tool for the id it is sent, with re-validated files', async () => {
    const executor = vi.fn(async () => okResult);
    const url = await start(executor, 'secret-token');
    const remote = createRemoteExecutor({ url, token: 'secret-token' });
    const results = await remote({ tool: linterById('ruff')!, files: [['a.py', 'x = 1\n'], ['README.md', '# hi\n'], ['../evil.py', 'x']], timeoutMs: 5000 });
    expect(results).toEqual(okResult);
    const request = (executor.mock.calls[0] as any)[0];
    // The runner uses its own registry entry, never anything from the request beyond the id.
    expect(request.tool).toBe(linterById('ruff'));
    expect(request.files).toEqual([['a.py', 'x = 1\n']]);
  });

  it('rejects unknown tools, wrong tokens and requests with no applicable files', async () => {
    const executor = vi.fn(async () => okResult);
    const url = await start(executor, 'secret-token');
    const post = (body: unknown, token = 'secret-token') => fetch(`${url}/v1/run`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post({ toolId: 'bash', files: [{ path: 'a.py', content: 'x' }] })).status).toBe(400);
    expect((await post({ toolId: 'ruff', files: [{ path: 'a.py', content: 'x' }] }, 'wrong')).status).toBe(401);
    expect((await post({ toolId: 'ruff', files: [{ path: 'a.js', content: 'x' }] })).status).toBe(400);
    expect((await post({ toolId: 'ruff', bin: '/bin/sh', args: ['-c', 'id'], files: [{ path: 'a.py', content: 'x' }] })).status).toBe(200);
    expect((executor.mock.calls[0] as any)[0].tool.bin).toBe('ruff');
    expect((await fetch(`${url}/healthz`)).status).toBe(200);
  });

  it('turns an unreachable or misbehaving runner into UNAVAILABLE, never a clean result', async () => {
    const down = createRemoteExecutor({ url: 'http://127.0.0.1:9' });
    expect((await down({ tool: linterById('ruff')!, files: [['a.py', 'x']], timeoutMs: 1000 }))[0].status).toBe('UNAVAILABLE');
    const bad = createRemoteExecutor({ url: 'http://runner', fetchImpl: (async () => new Response(JSON.stringify({ results: [{ status: 'CLEAN', report: '', root: '', exitCode: 0 }] }))) as any });
    expect((await bad({ tool: linterById('ruff')!, files: [['a.py', 'x']], timeoutMs: 1000 }))[0].status).toBe('UNAVAILABLE');
    const error = createRemoteExecutor({ url: 'http://runner', fetchImpl: (async () => new Response('busy', { status: 503 })) as any });
    expect((await error({ tool: linterById('ruff')!, files: [['a.py', 'x']], timeoutMs: 1000 }))[0].status).toBe('UNAVAILABLE');
  });
});
