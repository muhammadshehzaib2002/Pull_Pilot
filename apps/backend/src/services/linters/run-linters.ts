import { collectAddedLines } from '../diff-lines';
import { DiffFilterService } from '../diff-filter.service';
import { SEVERITY_RANK } from '../ai/finding-taxonomy';
import type {
  LinterCoverage, LinterExecutor, LinterFinding, LinterScanOutcome, LinterTool, LinterToolCoverage, RawLinterResult, ToolExecResult,
} from './types';
import { LINTER_TOOLS } from './registry';
import { prepareLinterFiles, selectTools, type ToolSelection } from './select';

/**
 * Orchestrates the linter pass for one review:
 * 1. keep only safe, bounded changed files;
 * 2. pick the tools whose file types appear in the change;
 * 3. run them (bounded concurrency and a total time budget);
 * 4. map reported paths back to the files supplied, keep results on added
 *    lines (or whole-file results, marked), cap the count;
 * 5. record a coverage row per applicable tool. A tool that is missing,
 *    times out, crashes, exceeds a cap or prints unusable output is SKIPPED
 *    or FAILED — never reported as a clean run.
 */

export const LINTER_RESULT_LIMITS = Object.freeze({ perRule: 10, perTool: 25, total: 60 });
export const DEFAULT_TOOL_TIMEOUT_MS = 60_000;
export const DEFAULT_LINTER_BUDGET_MS = 240_000;

export interface LintersRepoConfig { enabled: boolean; disabled: string[] }

export interface RunLintersOptions {
  /** Repo-relative path -> full content at the reviewed head commit. */
  files: Map<string, string>;
  /** The filtered review diff; decides which lines count as changed. */
  diff: string;
  config?: LintersRepoConfig;
  executor: LinterExecutor;
  tools?: LinterTool[];
  /** `local` (CLI) skips tools whose bundled config needs the runner image. */
  mode?: 'hosted' | 'local';
  budgetMs?: number;
  concurrency?: number;
  signal?: AbortSignal;
  now?: () => number;
}

export function disabledCoverage(by: 'OPERATOR' | 'REPOSITORY'): LinterScanOutcome {
  return { findings: [], coverage: { version: 1, status: 'DISABLED', disabledBy: by, tools: [], skippedFiles: 0 } };
}

export async function runLinters(options: RunLintersOptions): Promise<LinterScanOutcome> {
  if (options.config && !options.config.enabled) return disabledCoverage('REPOSITORY');
  const now = options.now ?? Date.now;
  const started = now();
  const budget = options.budgetMs ?? DEFAULT_LINTER_BUDGET_MS;
  const prepared = prepareLinterFiles(options.files);
  const selections = selectTools(options.tools ?? LINTER_TOOLS, prepared.files);
  const changed = changedLines(options.diff);
  const disabled = new Set(options.config?.disabled ?? []);

  const coverage: LinterToolCoverage[] = [];
  const perTool = new Map<string, LinterFinding[]>();
  const runnable: ToolSelection[] = [];
  for (const selection of selections) {
    const { tool } = selection;
    const row = baseRow(tool, selection.files.length);
    if (disabled.has(tool.id)) coverage.push({ ...row, status: 'SKIPPED', reason: 'DISABLED_BY_CONFIG' });
    else if (options.mode === 'local' && tool.local === false) coverage.push({ ...row, status: 'SKIPPED', reason: 'HOSTED_ONLY' });
    else { coverage.push(row); runnable.push(selection); }
  }

  const rows = new Map(coverage.map(row => [row.id, row]));
  let next = 0;
  const worker = async () => {
    while (next < runnable.length) {
      const selection = runnable[next++];
      const row = rows.get(selection.tool.id)!;
      const remaining = budget - (now() - started);
      if (options.signal?.aborted) { Object.assign(row, { status: 'FAILED', reason: 'ABORTED' }); continue; }
      if (remaining < 1000) { Object.assign(row, { status: 'SKIPPED', reason: 'TIME_BUDGET' }); continue; }
      const toolStart = now();
      const timeoutMs = Math.min(selection.tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS, remaining);
      let results: ToolExecResult[];
      try {
        results = await options.executor({ tool: selection.tool, files: selection.files, timeoutMs, signal: options.signal });
      } catch {
        results = [{ status: 'SPAWN_ERROR', exitCode: -1, report: '', root: '' }];
      }
      if (!Array.isArray(results)) results = [];
      row.durationMs = Math.max(0, now() - toolStart);
      const outcome = interpret(selection.tool, results);
      if ('reason' in outcome) { Object.assign(row, outcome); continue; }
      const known = new Set(selection.files.map(([path]) => path));
      const findings: LinterFinding[] = [];
      let unchangedLine = 0;
      for (const raw of outcome.results) {
        const path = mapPath(raw.path, results[0]?.root ?? '', known);
        if (!path) continue;
        if (raw.line && raw.line > 0) {
          if (!changed.get(path)?.has(raw.line)) { unchangedLine += 1; continue; }
          findings.push(toFinding(selection.tool, raw, path, raw.line, false));
        } else if (changed.has(path)) {
          findings.push(toFinding(selection.tool, raw, path, 0, true));
        }
      }
      const capped = capFindings(findings);
      row.status = 'RAN';
      row.findings = capped.kept.length;
      if (unchangedLine) row.unchangedLine = unchangedLine;
      if (capped.dropped) row.truncated = capped.dropped;
      perTool.set(selection.tool.id, capped.kept);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 2, runnable.length || 1)) }, worker));

  const merged = mergeAcrossTools([...perTool.values()].flat());
  const final = merged.slice(0, LINTER_RESULT_LIMITS.total);
  for (const dropped of merged.slice(LINTER_RESULT_LIMITS.total)) {
    const row = rows.get(dropped.toolId);
    if (row) { row.findings -= 1; row.truncated = (row.truncated ?? 0) + 1; }
  }
  // Rows for folded duplicates keep their own count; the summary reports kept findings.
  const status: LinterCoverage['status'] = coverage.length === 0 ? 'NOT_APPLICABLE'
    : coverage.every(row => row.status === 'RAN' || row.reason === 'DISABLED_BY_CONFIG') ? 'COMPLETE' : 'PARTIAL';
  return { findings: final, coverage: { version: 1, status, tools: coverage, skippedFiles: prepared.skipped } };
}

function baseRow(tool: LinterTool, files: number): LinterToolCoverage {
  return { id: tool.id, name: tool.name, kind: tool.kind, status: 'SKIPPED', files, findings: 0 };
}

type Interpretation = { results: RawLinterResult[] } | { status: 'SKIPPED' | 'FAILED'; reason: NonNullable<LinterToolCoverage['reason']> };

/** Decides RAN / SKIPPED / FAILED from the process results. Unknown means failed, never clean. */
export function interpret(tool: LinterTool, results: ToolExecResult[]): Interpretation {
  if (!results.length) return { status: 'FAILED', reason: 'SPAWN_ERROR' };
  const okCodes = tool.okExitCodes ?? [0, 1];
  const parsed: RawLinterResult[] = [];
  for (const result of results) {
    switch (result.status) {
      case 'MISSING': return { status: 'SKIPPED', reason: 'NOT_INSTALLED' };
      case 'TIMEOUT': return { status: 'FAILED', reason: 'TIMEOUT' };
      case 'OUTPUT_LIMIT': return { status: 'FAILED', reason: 'OUTPUT_LIMIT' };
      case 'UNAVAILABLE': return { status: 'FAILED', reason: 'RUNNER_UNAVAILABLE' };
      case 'ABORTED': return { status: 'FAILED', reason: 'ABORTED' };
      case 'SPAWN_ERROR': return { status: 'FAILED', reason: 'SPAWN_ERROR' };
      default: break;
    }
    if (!okCodes.includes(result.exitCode)) return { status: 'FAILED', reason: 'EXIT_CODE' };
    if (!result.report.trim()) {
      if (tool.emptyOutputOk) continue;
      return { status: 'FAILED', reason: 'UNPARSABLE_OUTPUT' };
    }
    try { parsed.push(...tool.parse(result.report)); }
    catch { return { status: 'FAILED', reason: 'UNPARSABLE_OUTPUT' }; }
  }
  return { results: parsed };
}

/** Added-line numbers per file in the reviewed diff (every changed file has an entry). */
export function changedLines(diff: string): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const chunk of DiffFilterService.splitDiffByFile(diff)) map.set(chunk.filename.replace(/^\.\//, ''), new Set());
  for (const line of collectAddedLines(diff)) {
    if (!map.has(line.filename)) map.set(line.filename, new Set());
    map.get(line.filename)!.add(line.lineNumber);
  }
  return map;
}

/** Maps a reported path to one of the files the tool was given; anything else is dropped. */
export function mapPath(reported: string, root: string, known: Set<string>): string | null {
  let path = reported.trim();
  if (/^file:/i.test(path)) {
    try { path = decodeURIComponent(path.replace(/^file:\/\//i, '').replace(/^file:/i, '')); } catch { return null; }
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
  }
  path = path.replace(/\\/g, '/');
  const normalizedRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (normalizedRoot && path.toLowerCase().startsWith(normalizedRoot.toLowerCase() + '/')) path = path.slice(normalizedRoot.length + 1);
  path = path.replace(/^(\.\/)+/, '');
  if (known.has(path)) return path;
  // Checkov prints scan-root-relative paths with a leading slash ("/infra/s3.tf").
  if (path.startsWith('/') && known.has(path.slice(1))) return path.slice(1);
  // Some tools print paths relative to a parent of the scan dir (e.g. ".../src/a.py").
  for (const candidate of known) if (path.endsWith('/' + candidate) && path.includes('aipr-lint-')) return candidate;
  return null;
}

function toFinding(tool: LinterTool, raw: RawLinterResult, path: string, line: number, fileLevel: boolean): LinterFinding {
  const where = fileLevel ? 'Whole file: ' : '';
  return {
    filePath: path, lineNumber: line, agentType: raw.category, priority: raw.severity,
    issue: `${where}[${tool.name}] ${raw.ruleId}: ${raw.message}`.slice(0, 500),
    suggestion: tool.kind === 'SECURITY'
      ? `Review this ${tool.name} result (${raw.ruleId}) and fix the flagged code or configuration.`
      : `Address this ${tool.name} result (${raw.ruleId}), or suppress it in code if it is intentional.`,
    source: 'LINTER', ruleKey: `linter:${tool.id}:${raw.ruleId}`.slice(0, 120), toolId: tool.id, ...(fileLevel ? { fileLevel: true } : {}),
  };
}

const rank = (finding: LinterFinding) => SEVERITY_RANK[finding.priority] ?? 0;

/** Most severe first; at most `perRule` per rule and `perTool` per tool. */
export function capFindings(findings: LinterFinding[]): { kept: LinterFinding[]; dropped: number } {
  const ordered = findings.slice().sort((a, b) => rank(b) - rank(a) || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber);
  const perRule = new Map<string, number>();
  const kept: LinterFinding[] = [];
  let dropped = 0;
  for (const finding of ordered) {
    const n = perRule.get(finding.ruleKey) ?? 0;
    if (n >= LINTER_RESULT_LIMITS.perRule || kept.length >= LINTER_RESULT_LIMITS.perTool) { dropped += 1; continue; }
    perRule.set(finding.ruleKey, n + 1);
    kept.push(finding);
  }
  return { kept, dropped };
}

const family = (finding: { agentType: string }) => finding.agentType === 'SECURITY' ? 'SECURITY' : 'QUALITY';

/** Several tools flagging the same line for the same kind of problem become one finding. */
export function mergeAcrossTools(findings: LinterFinding[]): LinterFinding[] {
  const ordered = findings.slice().sort((a, b) => rank(b) - rank(a) || a.toolId.localeCompare(b.toolId));
  const byPlace = new Map<string, LinterFinding>();
  const out: LinterFinding[] = [];
  for (const finding of ordered) {
    const key = JSON.stringify([finding.filePath, finding.lineNumber, family(finding), finding.fileLevel ? finding.ruleKey : '']);
    const existing = byPlace.get(key);
    if (existing) {
      existing.ruleKeys = [...new Set([...(existing.ruleKeys ?? [existing.ruleKey]), finding.ruleKey])].slice(0, 20);
      continue;
    }
    const copy = { ...finding, ruleKeys: [finding.ruleKey] };
    byPlace.set(key, copy);
    out.push(copy);
  }
  return out;
}
