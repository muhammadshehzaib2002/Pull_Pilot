import type { AiSuggestion, FindingCategory, FindingSeverity } from '../ai/finding-taxonomy';

/**
 * Linter / SAST tool framework types.
 *
 * Every tool is declared once in registry.ts. A declaration is data plus a
 * pure output parser: the binary name and argument list are fixed strings, the
 * only substitutions are framework-owned paths ({src}, {out}, {config}, {file})
 * and the framework's own list of written files ({files}, each prefixed "./").
 * Nothing in a declaration is ever taken from repository text or model output.
 */

export type LinterKind = 'SECURITY' | 'QUALITY';

/** One result as a parser sees it, before path mapping and changed-line filtering. */
export interface RawLinterResult {
  /** Path as the tool printed it (absolute, ./relative or file:// URI). */
  path: string;
  /** 1-based line; 0 or undefined means the tool reported a whole-file issue. */
  line?: number;
  ruleId: string;
  severity: FindingSeverity;
  category: FindingCategory;
  message: string;
}

export interface FileMatcher {
  /** Lower-case extensions including the dot, e.g. ".py". */
  extensions?: string[];
  /** Exact basenames (case-sensitive), e.g. "Dockerfile". */
  basenames?: string[];
  /** Regular expressions tested against the whole repo-relative path. */
  paths?: RegExp[];
  /** Every text file (secrets and typo scanners). Binary-looking files are still dropped. */
  anyText?: boolean;
  /** Optional content test; a matching path is only selected when its content also matches. */
  content?: RegExp;
  /** Optional extra path requirement (all of extensions/basenames/paths OR, then this AND). */
  within?: RegExp[];
}

export interface LinterTool {
  id: string;
  name: string;
  kind: LinterKind;
  /** Human-readable language / file-type list for docs and the dashboard. */
  languages: string[];
  /** Pinned version installed in the linter-runner image (docs/linters.md). */
  version: string;
  licence: string;
  match: FileMatcher;
  /** Binary name, resolved on PATH. Never repository-controlled. */
  bin: string;
  /** Fixed argument list. See the placeholder rules at the top of this file. */
  args: string[];
  /** Where the tool's report comes from. `file` is a fixed name inside {out}. */
  output: { from: 'stdout' } | { from: 'stderr' } | { from: 'file'; name: string };
  /** Exit codes that mean "ran to completion" (findings or not). Default [0, 1]. */
  okExitCodes?: number[];
  /** Empty report text is a clean run rather than unusable output. */
  emptyOutputOk?: boolean;
  timeoutMs?: number;
  /** Extra fixed environment for the tool; values may use {out}/{src}/{config}. */
  env?: Record<string, string>;
  /** Framework-authored files written into {src} before the run (never repository files). */
  setupFiles?: Record<string, string>;
  /** Run once per selected file with {file} (tools that accept only one input). */
  perFile?: boolean;
  /** False when the bundled config depends on packages installed only in the runner image. */
  local?: boolean;
  /** Tool-specific config files that are never copied into its scan directory. */
  ignoreFiles?: RegExp[];
  parse: (output: string) => RawLinterResult[];
}

/** Process outcome of one tool run, identical for the local and the remote executor. */
export interface ToolExecResult {
  status: 'OK' | 'MISSING' | 'TIMEOUT' | 'OUTPUT_LIMIT' | 'SPAWN_ERROR' | 'UNAVAILABLE' | 'ABORTED';
  exitCode: number;
  /** The tool report selected by `output` (stdout, stderr or the output file). */
  report: string;
  /** Absolute scan directory the tool saw, used to map reported paths back to repo paths. */
  root: string;
}

export interface ToolExecRequest {
  tool: LinterTool;
  /** Repo-relative path -> content, already filtered for this tool. */
  files: Array<[string, string]>;
  /** Wall-clock limit for this run (the tool's own limit, shortened by the remaining scan budget). */
  timeoutMs: number;
  signal?: AbortSignal;
}

export type LinterExecutor = (request: ToolExecRequest) => Promise<ToolExecResult[]>;

export interface LinterFinding extends AiSuggestion {
  source: 'LINTER';
  /** "<tool id>:<rule id>", e.g. "bandit:B602". */
  ruleKey: string;
  toolId: string;
  /** The tool reported the whole file, not a line; shown in the summary only. */
  fileLevel?: boolean;
}

export type LinterToolStatus = 'RAN' | 'SKIPPED' | 'FAILED';

export type LinterSkipReason =
  | 'DISABLED_BY_CONFIG' | 'NOT_INSTALLED' | 'HOSTED_ONLY' | 'TIME_BUDGET' | 'NO_SCANNABLE_FILES';
export type LinterFailReason =
  | 'TIMEOUT' | 'OUTPUT_LIMIT' | 'EXIT_CODE' | 'UNPARSABLE_OUTPUT' | 'SPAWN_ERROR' | 'RUNNER_UNAVAILABLE' | 'ABORTED';

export interface LinterToolCoverage {
  id: string;
  name: string;
  kind: LinterKind;
  status: LinterToolStatus;
  reason?: LinterSkipReason | LinterFailReason;
  /** Files handed to the tool. */
  files: number;
  /** Findings kept after changed-line filtering and caps. */
  findings: number;
  /** Results dropped because they were on unchanged lines. */
  unchangedLine?: number;
  /** Findings dropped by the per-tool / per-rule / total caps. */
  truncated?: number;
  durationMs?: number;
}

export interface LinterCoverage {
  version: 1;
  /** DISABLED: switched off by the operator or the repository; no tool ran. */
  status: 'COMPLETE' | 'PARTIAL' | 'DISABLED' | 'NOT_APPLICABLE';
  disabledBy?: 'OPERATOR' | 'REPOSITORY';
  tools: LinterToolCoverage[];
  /** Files excluded from every tool: unsafe names, size limits, file cap. */
  skippedFiles: number;
}

export interface LinterScanOutcome {
  findings: LinterFinding[];
  coverage: LinterCoverage;
}

export type { FindingCategory, FindingSeverity };
