import { execFile } from 'child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve as resolvePath, dirname } from 'path';
import { normalizeSeverity, type FindingSeverity } from '../ai/finding-taxonomy';
import { SecuritySuggestion, MAX_FINDINGS_PER_RULE } from './probe-types';
import { SEMGREP_BIN, SEMGREP_RULES, SEMGREP_TIMEOUT_MS } from '../../utils/constants';

/**
 * Semgrep adapter — an *optional* second SAST pass on top of the built-in
 * regex rules.
 *
 * Semgrep is a mature, community-maintained static-analysis engine. Rather
 * than try to reproduce its breadth of rules, we shell out to it when the
 * binary is available and fold its findings into the same SAST probe. When the
 * binary is absent, or the run fails, the pass is skipped and the built-in
 * rules still run — an external scanner must never be able to fail a review.
 *
 * Files to scan come from the caller (the worker fetches the changed files'
 * full contents from GitHub); Semgrep needs whole files, not diff hunks. They
 * are written to a throwaway temp directory, scanned there, and deleted.
 */

export interface SemgrepExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  /** True when the binary could not be spawned (not installed / not on PATH). */
  missing?: boolean;
  /** Process failures are distinct from Semgrep's findings-only exit code 1. */
  executionFailure?: 'INTERRUPTED' | 'OUTPUT_LIMIT' | 'SPAWN_ERROR';
}

/** Runs the semgrep binary. Injectable so tests never spawn a real process. */
export type SemgrepRunner = (
  args: string[],
  cwd: string,
  timeoutMs: number,
) => Promise<SemgrepExecResult>;

export interface SemgrepOptions {
  /** Repo-relative path -> full file content. */
  files: Map<string, string>;
  bin?: string;
  rules?: string;
  timeoutMs?: number;
  runner?: SemgrepRunner;
}

/** Semgrep JSON output, narrowed to the fields we consume. */
interface SemgrepJson {
  results: unknown[];
  errors?: unknown;
  skipped_rules?: unknown;
}

interface SemgrepResult {
  check_id: string;
  path: string;
  start: { line: number };
  extra?: {
    message?: string;
    severity?: string;
    // Rule-author metadata is arbitrary JSON; use these fields only if usable.
    metadata?: { severity?: unknown; description?: unknown };
  };
}

const MAX_FILES = 60;
const MAX_FILE_BYTES = 200_000;

/**
 * Outcome of one Semgrep pass. Unlike the old optional-`null` contract this
 * tells the caller *why* nothing was produced, so the SAST probe can truthfully
 * report DEGRADED instead of pretending the extra pass ran.
 */
export interface SemgrepRun {
  findings: SecuritySuggestion[];
  /** True when the extra pass was unavailable or incomplete, including a
   *  partially successful report with scan errors or unusable findings. */
  degraded: boolean;
  /** Human-readable reason for a degraded run, for the probe's detail field. */
  reason?: string;
}

/**
 * Runs Semgrep over the supplied changed files.
 *
 * Findings are normalized into `SecuritySuggestion`. A `degraded: true` result
 * means Semgrep did not run to completion (binary missing, unparsable output,
 * no files, a crash or reported scan errors); valid partial findings and
 * built-in SAST results are retained either way,
 * but must not report the optional pass as a successful scan.
 */
export async function runSemgrep(options: SemgrepOptions): Promise<SemgrepRun> {
  const files = selectScannableFiles(options.files);
  if (files.length === 0) {
    return { findings: [], degraded: true, reason: 'no scannable changed files' };
  }

  const bin = options.bin ?? SEMGREP_BIN;
  const rules = options.rules ?? SEMGREP_RULES;
  const timeoutMs = options.timeoutMs ?? SEMGREP_TIMEOUT_MS;
  const runner = options.runner ?? defaultRunner(bin);

  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), 'aipr-semgrep-'));

    for (const [path, content] of files) {
      const target = safeJoin(dir, path);
      if (!target) continue;
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    }

    // `--metrics=off` keeps source paths off Semgrep's telemetry. Exit status
    // and report errors both determine whether the scan actually completed.
    const exec = await runner(
      ['--json', '--quiet', '--metrics=off', '--config', rules, '.'],
      dir,
      timeoutMs,
    );

    if (exec.missing) {
      console.log('ℹ️  Semgrep not found on PATH; skipping the extra SAST pass.');
      return { findings: [], degraded: true, reason: 'semgrep binary not found (install it or disable security.semgrep)' };
    }

    const parsed = parseSemgrepJson(exec.stdout);
    if (!parsed) {
      return {
        findings: [],
        degraded: true,
        reason: 'semgrep produced no usable output',
      };
    }

    const results = parsed.results.filter(isSemgrepResult);
    const findings = toFindings(results);
    const reasons: string[] = [];
    if (exec.executionFailure) {
      const processReasons = { INTERRUPTED: 'semgrep process timed out or was interrupted',
        OUTPUT_LIMIT: 'semgrep process output exceeded its limit', SPAWN_ERROR: 'semgrep process could not run' };
      reasons.push(processReasons[exec.executionFailure]);
    }
    // Code 1 is a successful findings-only exit, never proof of a clean scan.
    if (exec.exitCode !== 0 && exec.exitCode !== 1) reasons.push(`semgrep exited with code ${exec.exitCode}`);
    else if (exec.exitCode === 1 && results.length === 0) reasons.push('semgrep exited with code 1 without usable findings');
    for (const field of ['errors', 'skipped_rules'] as const) {
      const entries = parsed[field];
      if (entries === undefined) continue;
      if (!Array.isArray(entries)) reasons.push(`semgrep returned an invalid ${field} field`);
      else if (entries.length) reasons.push(`semgrep reported ${entries.length} ${field === 'errors' ? 'scan error(s)' : 'skipped rule(s)'}`);
    }
    if (results.length !== parsed.results.length) reasons.push('semgrep returned malformed findings');
    return { findings, degraded: reasons.length > 0, ...(reasons.length ? { reason: reasons.join('; ') } : {}) };
  } catch {
    // Scanner diagnostics may contain private source or credentials. Expose
    // only fixed process/schema reasons, never raw stderr or exception text.
    console.warn('Semgrep pass failed; continuing with built-in SAST only.');
    return {
      findings: [],
      degraded: true,
      reason: 'semgrep pass failed',
    };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Keeps only source-sized files we can safely scan. */
function selectScannableFiles(files: Map<string, string>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [path, content] of files) {
    if (out.length >= MAX_FILES) break;
    if (content.length === 0 || content.length > MAX_FILE_BYTES) continue;
    if (!isSafeRelativePath(path)) continue;
    out.push([path, content]);
  }
  return out;
}

/** True for a repo-relative path with no absolute prefix and no `..` escape. */
function isSafeRelativePath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false;
  return !normalized.split('/').some((segment) => segment === '..');
}

/** Joins a validated relative path under `root`; returns null when unsafe. */
function safeJoin(root: string, path: string): string | null {
  if (!isSafeRelativePath(path)) return null;
  return resolvePath(root, path.replace(/\\/g, '/'));
}

function parseSemgrepJson(stdout: string): SemgrepJson | null {
  const text = stdout.trim();
  if (!text) return null;
  try {
    return semgrepEnvelope(JSON.parse(text));
  } catch {
    // Semgrep occasionally prints a banner before the JSON object; recover the
    // outermost object rather than discarding an otherwise valid run.
    const start = stdout.indexOf('{');
    const end = stdout.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
      return semgrepEnvelope(JSON.parse(stdout.slice(start, end + 1)));
    } catch {
      return null;
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function semgrepEnvelope(value: unknown): SemgrepJson | null {
  return isObject(value) && Array.isArray(value.results)
    ? { results: value.results, errors: value.errors, skipped_rules: value.skipped_rules } : null;
}

function isSemgrepResult(value: unknown): value is SemgrepResult {
  if (!isObject(value) || typeof value.check_id !== 'string' || !value.check_id ||
      typeof value.path !== 'string' || !value.path || !isObject(value.start) ||
      !Number.isSafeInteger(value.start.line) || Number(value.start.line) < 1) return false;
  if (value.extra === undefined) return true;
  if (!isObject(value.extra)) return false;
  const metadata = value.extra.metadata;
  if (metadata !== undefined && !isObject(metadata)) return false;
  return [value.extra.message, value.extra.severity]
    .every(field => field === undefined || typeof field === 'string');
}

function toFindings(results: SemgrepResult[]): SecuritySuggestion[] {
  const findings: SecuritySuggestion[] = [];
  const counts = new Map<string, number>();

  for (const result of results) {
    const filePath = normalizeResultPath(result.path ?? '');
    const line = Number.isFinite(result.start?.line) ? Number(result.start!.line) : 1;
    const checkId = result.check_id ?? 'semgrep';
    const ruleKey = `semgrep:${checkId}`;

    const n = counts.get(ruleKey) ?? 0;
    if (n >= MAX_FINDINGS_PER_RULE) continue;
    counts.set(ruleKey, n + 1);

    const description = result.extra?.metadata?.description;
    const message =
      (typeof description === 'string' ? description : undefined) ||
      result.extra?.message ||
      `Semgrep rule ${checkId} matched.`;

    findings.push({
      filePath,
      lineNumber: line,
      agentType: 'SECURITY',
      source: 'SAST',
      ruleKey,
      issue: `${checkId} — ${truncate(message, 200)}`,
      suggestion: 'Review the matched pattern and apply the guidance for this Semgrep rule.',
      priority: semgrepSeverity(result.extra),
    });
  }

  return findings;
}

/** Prefers the rule's own metadata severity, then Semgrep's coarse level. */
function semgrepSeverity(extra: SemgrepResult['extra']): FindingSeverity {
  const fromMetadata = normalizeSeverity(extra?.metadata?.severity);
  if (fromMetadata) return fromMetadata;
  switch ((extra?.severity ?? '').toUpperCase()) {
    case 'ERROR':
      return 'HIGH';
    case 'WARNING':
      return 'MEDIUM';
    case 'INFO':
      return 'LOW';
    default:
      return 'MEDIUM';
  }
}

function normalizeResultPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function truncate(value: string, max: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean;
}

/** Default runner: spawn the binary, tolerating Semgrep's non-zero exit codes. */
function defaultRunner(bin: string): SemgrepRunner {
  return (args, cwd, timeoutMs) =>
    new Promise((resolve) => {
      execFile(
        bin,
        args,
        { cwd, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
        (error, stdout, stderr) => {
          const err = error as { code?: number | string; killed?: boolean; signal?: string | null } | null;
          if (err && err.code === 'ENOENT') {
            resolve({ stdout: '', stderr: '', exitCode: -1, missing: true });
            return;
          }
          // Never collapse timeouts, signals or buffer errors into exit 1:
          // that status can legitimately mean Semgrep found issues.
          const exitCode = err && typeof err.code === 'number' ? err.code : err ? -1 : 0;
          const executionFailure = err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'OUTPUT_LIMIT'
            : err?.killed || err?.signal ? 'INTERRUPTED'
            : err && typeof err.code !== 'number' ? 'SPAWN_ERROR' : undefined;
          resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode, ...(executionFailure ? { executionFailure } : {}) });
        },
      );
    });
}
