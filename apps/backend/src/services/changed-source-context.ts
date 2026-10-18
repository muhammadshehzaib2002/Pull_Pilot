import { DiffFilterService } from './diff-filter.service';
import type { ChangedSourceExcerpt } from './ai/context-prompt';

export const CHANGED_SOURCE_CHAR_LIMIT = 16000;
const PER_FILE_CHAR_LIMIT = 12000;
const WINDOW_LINES = 50;

/** Reuse exact-head source already read by discovery. No network or code execution.
 * Whole lines only: an omitted or oversized line must not become a false citation. */
export function changedSourceContext(diff: string, contents: Map<string, string>, eligible: string[], maxFiles: number) {
  const excerpts: ChangedSourceExcerpt[] = [];
  const allowed = new Set(eligible);
  const selected = new Set<string>();
  let remaining = CHANGED_SOURCE_CHAR_LIMIT;
  let incomplete = false;
  for (const chunk of DiffFilterService.splitDiffByFile(diff)) {
    const path = chunk.filename.replace(/^\.\//, '');
    if (!allowed.has(path)) continue;
    const source = contents.get(path);
    if (source === undefined || selected.size >= maxFiles || remaining <= 0) { incomplete = true; continue; }
    selected.add(path);
    const lines = source.split(/\r?\n/);
    const windows: Array<[number, number]> = source.length <= Math.min(PER_FILE_CHAR_LIMIT, remaining)
      ? [[0, lines.length]] : [...chunk.content.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)]
        .slice(0, 8).map(match => {
          const first = Math.max(0, Number(match[1]) - 1);
          return [Math.max(0, first - WINDOW_LINES), Math.min(lines.length, first + Math.min(Number(match[2] ?? 1), WINDOW_LINES) + WINDOW_LINES)] as [number, number];
        });
    if (windows.length !== 1 || windows[0][1] !== lines.length) {
      incomplete = true;
      windows.push([0, Math.min(24, lines.length)]);
    }
    let fileBudget = Math.min(PER_FILE_CHAR_LIMIT, remaining);
    const included = new Set<number>();
    for (const [start, end] of windows) {
      let first = -1;
      const collected: string[] = [];
      const flush = () => {
        if (!collected.length) return;
        excerpts.push({ path, startLine: first + 1, endLine: first + collected.length,
          totalLines: lines.length, content: collected.join('\n') });
        collected.length = 0; first = -1;
      };
      for (let i = start; i < end; i++) {
        if (included.has(i)) { flush(); continue; }
        const cost = lines[i].length + 1;
        if (cost > fileBudget) { incomplete = true; flush(); break; }
        if (first < 0) first = i;
        collected.push(lines[i]); included.add(i);
        fileBudget -= cost; remaining -= cost;
      }
      flush();
    }
  }
  return { excerpts: excerpts.sort((a, b) => a.path.localeCompare(b.path) || a.startLine - b.startLine), incomplete,
    fileCount: new Set(excerpts.map(file => file.path)).size };
}
