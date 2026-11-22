/**
 * "Was the flagged code changed by a later commit?" for one finding.
 *
 * The finding's line is a line number in the file at the reviewed head commit.
 * GitHub's compare (reviewed head ... new head) gives unified-diff patches
 * whose old side uses exactly those coordinates, so line shifts elsewhere in
 * the file never move the finding: only removals or insertions inside a small
 * window around the old line count. Anything we cannot read safely is UNKNOWN.
 *
 * ADDRESSED means "the flagged lines were changed", not "the defect was fixed".
 */
import type { AddressedValue } from './signals';

/** Old-side lines on either side of the finding that still count as "its hunk". */
export const ADDRESSED_WINDOW = 3;
/** GitHub returns at most 300 files from a compare; a full page may be cut short. */
export const COMPARE_FILE_LIMIT = 300;

export interface ComparedFile {
  filename: string;
  previous_filename?: string | null;
  status: string;
  patch?: string | null;
  changes?: number | null;
}

export interface CompareResult {
  /** GitHub compare status: ahead, identical, behind or diverged. */
  status: string;
  files: ComparedFile[];
  /** True when the file list may be incomplete. */
  truncated?: boolean;
}

export interface OldSideChanges { removed: Set<number>; insertedAfter: Set<number> }

/** Old-side line numbers a patch removes, and old lines after which it inserts. Null if unreadable. */
export function parseOldSideChanges(patch: string): OldSideChanges | null {
  const removed = new Set<number>(), insertedAfter = new Set<number>();
  let oldLine: number | null = null, sawHunk = false;
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      sawHunk = true;
      const start = Number(header[1]);
      // A zero-length old range ("-12,0") inserts after line 12.
      oldLine = header[2] === '0' ? start + 1 : start;
      continue;
    }
    if (oldLine === null) continue;
    if (line.startsWith('\\')) continue;
    if (line.startsWith('-')) { removed.add(oldLine); oldLine++; }
    else if (line.startsWith('+')) insertedAfter.add(oldLine - 1);
    else if (line.startsWith(' ') || line === '') oldLine++;
    else return null;
  }
  return sawHunk ? { removed, insertedAfter } : null;
}

/**
 * Decide ADDRESSED / NOT_ADDRESSED / OUTDATED / UNKNOWN for a finding at
 * `path:line` (reviewed head) given the compare to the newer head.
 * `threadOutdated` is GitHub's own "outdated" flag, used only when the compare
 * itself cannot be trusted (for example after a force-push).
 */
export function evaluateAddressed(compare: CompareResult | null, finding: { path?: string | null; line?: number | null },
  threadOutdated?: boolean): AddressedValue {
  const usable = compare && compare.status === 'ahead';
  if (!usable) return compare?.status === 'identical' ? 'NOT_ADDRESSED' : threadOutdated ? 'OUTDATED' : 'UNKNOWN';
  const { path, line } = finding;
  if (!path || !line || !Number.isSafeInteger(line) || line < 1) return 'UNKNOWN';
  const direct = compare.files.filter(f => f.filename === path && f.status !== 'renamed');
  const renamed = compare.files.filter(f => f.status === 'renamed' && f.previous_filename === path);
  // A file renamed away while a new one appears at the old path is ambiguous.
  if (direct.length + renamed.length > 1) return 'UNKNOWN';
  const entry = renamed[0] ?? direct[0];
  if (!entry) {
    const truncated = compare.truncated || compare.files.length >= COMPARE_FILE_LIMIT;
    return truncated ? 'UNKNOWN' : 'NOT_ADDRESSED';
  }
  if (entry.status === 'removed') return 'OUTDATED';
  if (entry.status === 'added' || entry.status === 'copied') return 'UNKNOWN';
  if (!entry.patch) return entry.status === 'renamed' && entry.changes === 0 ? 'NOT_ADDRESSED' : 'UNKNOWN';
  const changes = parseOldSideChanges(entry.patch);
  if (!changes) return 'UNKNOWN';
  for (let k = line - ADDRESSED_WINDOW; k <= line + ADDRESSED_WINDOW; k++) if (changes.removed.has(k)) return 'ADDRESSED';
  for (let k = line - ADDRESSED_WINDOW - 1; k <= line + ADDRESSED_WINDOW; k++) if (changes.insertedAfter.has(k)) return 'ADDRESSED';
  return 'NOT_ADDRESSED';
}
