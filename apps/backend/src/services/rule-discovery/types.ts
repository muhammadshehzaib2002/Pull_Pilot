/** Where a learned convention came from; each source has its own evidence shape. */
export type DiscoveredRuleSource = 'INSTRUCTIONS' | 'CODE_PATTERN' | 'FIX_HISTORY';

/** A project convention learned from the repository itself, never owner-written. */
export interface DiscoveredRule {
  id: string;
  source: DiscoveredRuleSource;
  guideline: string;
  /** Short, checkable provenance: a file:line, a count, or example commit subjects. */
  evidence: string;
  confidence: 'HIGH' | 'MEDIUM';
  /** Repository globs the rule applies to; absent means the whole repository. */
  include?: string[];
}

export interface DiscoveryFile { path: string; content: string }
export interface DiscoveryCommit { sha: string; subject: string; body?: string; files?: string[] }

export interface DiscoveryReceipt {
  version: 1;
  instructions: { files: string[]; rules: number };
  patterns: { filesScanned: number; rules: number };
  history: { commits: number; fixCommits: number; rules: number };
  /** True when a source limit stopped reading before the repository was exhausted. */
  incomplete: boolean;
  /** Present once the model has sorted doc lines into code rules and process notes. */
  classification?: { status: 'COMPLETE' | 'FAILED' | 'SKIPPED'; checked: number; removed: number };
}

export interface DiscoveryResult { rules: DiscoveredRule[]; receipt: DiscoveryReceipt }
