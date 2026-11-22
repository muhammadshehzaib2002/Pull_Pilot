import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve as resolvePath, sep } from 'node:path';
import type { LinterExecutor, LinterTool, ToolExecRequest, ToolExecResult } from './types';
import { isSafeLinterPath } from './select';

/**
 * Runs one linter as a separate process with a fixed argument list.
 *
 * - The process sees a fresh temp directory holding only the files selected
 *   for that tool (plus framework-authored setup files), never a checkout.
 * - Its environment is built from scratch: none of the worker's variables
 *   (database URL, encryption key, API keys, GitHub credentials) are passed.
 *   HOME/XDG/TMP point into the temp directory, and proxy variables point at
 *   a closed local port as a second barrier behind the runner's no-network
 *   container (tools that honour proxies fail closed if a flag is missed).
 * - Wall-clock timeout, output-size cap and, on Linux with `prlimit`, a CPU
 *   time / file-size limit. Timeouts kill the whole process group.
 * - Never a shell: argv goes straight to execve.
 */

export const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_STDERR_BYTES = 256 * 1024;

export interface LocalExecutorOptions {
  /** Directory holding the bundled tool configs ({config}). */
  configDir: string;
  /** Parent for temp scan directories. Defaults to the OS temp dir. */
  tmpRoot?: string;
  maxOutputBytes?: number;
  /** Wrap each tool in `prlimit --cpu=<s> --fsize=<bytes>` (Linux runner image). */
  prlimit?: boolean;
  /** PATH (and Windows essentials) used to resolve tool binaries. Defaults to this process. */
  baseEnv?: NodeJS.ProcessEnv;
  /** Injectable for tests. */
  spawnImpl?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
}

/** Variables copied from the host environment. Everything else is dropped. */
const PASSTHROUGH = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'JAVA_HOME', 'GOROOT'];

export function toolEnvironment(tool: LinterTool, dirs: { src: string; out: string; config: string }, baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of PASSTHROUGH) if (baseEnv[key]) env[key] = baseEnv[key];
  const home = join(dirs.out, 'home');
  const closed = 'http://127.0.0.1:9';
  Object.assign(env, {
    HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'), XDG_DATA_HOME: join(home, '.local'),
    TMPDIR: join(dirs.out, 'tmp'), TMP: join(dirs.out, 'tmp'), TEMP: join(dirs.out, 'tmp'),
    LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', NO_COLOR: '1', CI: 'true',
    HTTP_PROXY: closed, HTTPS_PROXY: closed, ALL_PROXY: closed, http_proxy: closed, https_proxy: closed, all_proxy: closed,
    NO_PROXY: '', no_proxy: '', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', NODE_OPTIONS: '', npm_config_offline: 'true',
  });
  for (const [key, value] of Object.entries(tool.env ?? {})) env[key] = expandPlaceholders(value, dirs);
  return env;
}

export function expandPlaceholders(value: string, dirs: { src: string; out: string; config: string; file?: string }): string {
  return value.replace(/\{(src|out|config|file)\}/g, (_, key: 'src' | 'out' | 'config' | 'file') => dirs[key] ?? '');
}

/** Fixed argv for one run. `{files}` expands to the framework's own written files, each "./"-prefixed. */
export function buildArgs(tool: LinterTool, dirs: { src: string; out: string; config: string; file?: string }, files: string[]): string[] {
  const args: string[] = [];
  for (const arg of tool.args) {
    if (arg === '{files}') args.push(...files.map(file => `./${file}`));
    else if (arg === '{file}') args.push(`./${dirs.file ?? ''}`);
    else args.push(expandPlaceholders(arg, dirs));
  }
  return args;
}

function safeJoin(root: string, path: string): string | null {
  if (!isSafeLinterPath(path)) return null;
  const target = resolvePath(root, path);
  return target.startsWith(root + sep) ? target : null;
}

export function createLocalExecutor(options: LocalExecutorOptions): LinterExecutor {
  const baseEnv = options.baseEnv ?? process.env;
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const spawnImpl = options.spawnImpl ?? spawn;

  return async (request: ToolExecRequest): Promise<ToolExecResult[]> => {
    const { tool } = request;
    let base: string | null = null;
    try {
      base = await mkdtemp(join(options.tmpRoot ?? tmpdir(), 'aipr-lint-'));
      const src = join(base, 'src'), out = join(base, 'out');
      for (const dir of [src, out, join(out, 'home'), join(out, 'tmp')]) await mkdir(dir, { recursive: true });
      const written: string[] = [];
      for (const [path, content] of request.files) {
        const target = safeJoin(src, path);
        if (!target) continue;
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
        written.push(path);
      }
      for (const [name, content] of Object.entries(tool.setupFiles ?? {})) {
        // Setup names are framework constants; never overwrite a selected file.
        if (written.includes(name)) continue;
        await writeFile(join(src, name), content, 'utf8');
      }
      const root = await realpath(src).catch(() => src);
      const dirs = { src: root, out, config: options.configDir };
      const env = toolEnvironment(tool, dirs, baseEnv);
      const runs = tool.perFile ? written.map(file => ({ ...dirs, file })) : [dirs];
      const results: ToolExecResult[] = [];
      const started = Date.now();
      for (const runDirs of runs) {
        const remaining = request.timeoutMs - (Date.now() - started);
        if (remaining <= 0) { results.push({ status: 'TIMEOUT', exitCode: -1, report: '', root }); break; }
        const args = buildArgs(tool, runDirs, written);
        const result = await runProcess(spawnImpl, tool, args, { cwd: root, env, timeoutMs: remaining, maxOutput,
          prlimit: options.prlimit ?? false, signal: request.signal });
        let report = result.status === 'OK' ? (tool.output.from === 'stderr' ? result.stderr : result.stdout) : '';
        if (result.status === 'OK' && tool.output.from === 'file') {
          const file = join(out, tool.output.name);
          const info = await stat(file).catch(() => null);
          if (info && info.size > maxOutput) { results.push({ status: 'OUTPUT_LIMIT', exitCode: result.exitCode, report: '', root }); continue; }
          report = info ? await readFile(file, 'utf8') : '';
          await rm(file, { force: true });
        }
        results.push({ status: result.status, exitCode: result.exitCode, report, root });
        if (result.status !== 'OK') break;
      }
      return results;
    } catch {
      // Diagnostics may contain repository content; report a fixed reason only.
      return [{ status: 'SPAWN_ERROR', exitCode: -1, report: '', root: '' }];
    } finally {
      if (base) await rm(base, { recursive: true, force: true }).catch(() => {});
    }
  };
}

interface ProcessResult { status: ToolExecResult['status']; exitCode: number; stdout: string; stderr: string }

function runProcess(spawnImpl: NonNullable<LocalExecutorOptions['spawnImpl']>, tool: LinterTool, args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; maxOutput: number; prlimit: boolean; signal?: AbortSignal }): Promise<ProcessResult> {
  return new Promise(resolve => {
    if (options.signal?.aborted) { resolve({ status: 'ABORTED', exitCode: -1, stdout: '', stderr: '' }); return; }
    const cpuSeconds = Math.max(5, Math.ceil(options.timeoutMs / 1000));
    const [command, argv] = options.prlimit
      ? ['prlimit', [`--cpu=${cpuSeconds}`, `--fsize=${options.maxOutput * 4}`, '--nofile=1024', '--', tool.bin, ...args]]
      : [tool.bin, args];
    let child: ChildProcess;
    try {
      child = spawnImpl(command, argv, { cwd: options.cwd, env: options.env, shell: false, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    } catch (error) {
      resolve({ status: spawnFailure(error), exitCode: -1, stdout: '', stderr: '' });
      return;
    }
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    let outBytes = 0, errBytes = 0, settled = false, forced: ToolExecResult['status'] | null = null;
    const kill = (status: ToolExecResult['status']) => {
      if (forced) return;
      forced = status;
      try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
      catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    };
    const timer = setTimeout(() => kill('TIMEOUT'), options.timeoutMs);
    const onAbort = () => kill('ABORTED');
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => {
      outBytes += chunk.length;
      if (outBytes > options.maxOutput) kill('OUTPUT_LIMIT'); else stdout.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      errBytes += chunk.length;
      const limit = tool.output.from === 'stderr' ? options.maxOutput : MAX_STDERR_BYTES;
      if (errBytes > limit) { if (tool.output.from === 'stderr') kill('OUTPUT_LIMIT'); } else stderr.push(chunk);
    });
    const finish = (result: ProcessResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    child.on('error', error => finish({ status: spawnFailure(error), exitCode: -1, stdout: '', stderr: '' }));
    child.on('close', (code, signal) => {
      if (forced) { finish({ status: forced, exitCode: -1, stdout: '', stderr: '' }); return; }
      const exitCode = typeof code === 'number' ? code : -1;
      // prlimit reports a binary it cannot exec as 127 (ENOENT) / 126 (EACCES).
      if (options.prlimit && (exitCode === 127 || exitCode === 126)) { finish({ status: 'MISSING', exitCode, stdout: '', stderr: '' }); return; }
      // SIGXCPU / SIGXFSZ from prlimit, or any other signal, is a timeout-class failure.
      if (signal) { finish({ status: signal === 'SIGXFSZ' ? 'OUTPUT_LIMIT' : 'TIMEOUT', exitCode: -1, stdout: '', stderr: '' }); return; }
      finish({ status: 'OK', exitCode, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') });
    });
  });
}

function spawnFailure(error: unknown): ToolExecResult['status'] {
  const code = (error as { code?: string } | null)?.code;
  // EINVAL: Windows refuses .cmd/.bat shims without a shell; treat as not runnable here.
  return code === 'ENOENT' || code === 'EINVAL' ? 'MISSING' : 'SPAWN_ERROR';
}
