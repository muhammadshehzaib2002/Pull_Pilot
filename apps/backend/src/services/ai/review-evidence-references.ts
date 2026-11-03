import { createHash } from 'node:crypto';
import { DiffFilterService } from '../diff-filter.service';

export interface ReviewEvidenceReference {
  id: string;
  path: string;
  side: 'before' | 'after';
  lineNumber: number;
  text: string;
}

// Per-review prompt labels, never stored; 48 bits stays unique within one diff and keeps
// large single-file changes inside the prompt budget (each changed line carries one).
export const EVIDENCE_ID = /^e1_[a-f0-9]{12}$/;
export const evidenceLocationKey = (path: string, side: string, line: number) => JSON.stringify([path, side, line]);
const safePath = (path: string) => Boolean(path) && path.length <= 1024 && path !== 'unknown' && path !== '/dev/null' &&
  !path.startsWith('/') && !/[\\\x00-\x1f]/.test(path) && !path.split('/').some(part => part === '..' || part === '.');

/** Only assigned changed lines can authorize ID evidence. The full diff binds
 * the catalog to this review group; identical source in another input is stale.
 * Repository text that looks like a label never enters the catalog as an ID. */
export function reviewEvidenceReferences(diff: string): Map<string, ReviewEvidenceReference> {
  const scope = createHash('sha256').update(diff).digest('hex');
  const locations = new Map<string, ReviewEvidenceReference>();
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  const add = (path: string, side: 'before' | 'after', lineNumber: number, text: string, changed: boolean) => {
    if (!safePath(path) || !Number.isSafeInteger(lineNumber) || lineNumber < 1 || lineNumber > 2147483647) return;
    const key = evidenceLocationKey(path, side, lineNumber);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
    if (!changed || !text.trim()) return;
    const id = 'e1_' + createHash('sha256').update(JSON.stringify([scope, path, side, lineNumber, text])).digest('hex').slice(0, 12);
    locations.set(key, { id, path, side, lineNumber, text });
  };
  for (const chunk of DiffFilterService.splitDiffByFile(diff)) {
    const path = chunk.filename.replace(/^\.\//, '');
    const oldPath = /^--- a\/(.+)$/m.exec(chunk.content)?.[1].replace(/\r$/, '') ?? path;
    let before = 0, after = 0, inHunk = false;
    for (const line of chunk.content.split('\n')) {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) { before = Number(hunk[1]); after = Number(hunk[2]); inHunk = true; continue; }
      if (!inHunk || line.startsWith('\\')) continue;
      if (line.startsWith('-')) add(oldPath, 'before', before++, line.slice(1), true);
      else if (line.startsWith('+')) add(path, 'after', after++, line.slice(1), true);
      else if (line.startsWith(' ')) {
        add(oldPath, 'before', before++, line.slice(1), false);
        add(path, 'after', after++, line.slice(1), false);
      }
    }
  }
  return new Map([...locations.entries()].filter(([key]) => !ambiguous.has(key)).map(([, ref]) => [ref.id, ref]));
}
