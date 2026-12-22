import type { CallGraph, SymbolRef } from './index';

/** New-side line numbers touched by each file in a unified diff. A pure deletion maps to the line it sat before. */
export function changedLinesByFile(diff: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  let file: string | undefined;
  let line = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) { file = undefined; continue; }
    if (raw.startsWith('+++ ')) { const name = raw.slice(4).trim(); file = name === '/dev/null' ? undefined : name.replace(/^b\//, '').replace(/^"|"$/g, ''); continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) { line = Number(hunk[1]); continue; }
    if (!file || !line) continue;
    const lines = out.get(file) ?? [];
    if (raw.startsWith('+') && !raw.startsWith('+++')) { lines.push(line++); }
    else if (raw.startsWith('-') && !raw.startsWith('---')) { lines.push(Math.max(1, line)); }
    else if (raw.startsWith(' ')) line++;
    if (lines.length) out.set(file, lines);
  }
  return out;
}

/** Definitions in the head version of each changed file that the diff touches. */
export function changedSymbols(graph: CallGraph, diff: string, maxSymbols = Infinity): SymbolRef[] {
  const out: SymbolRef[] = [];
  for (const [path, lines] of changedLinesByFile(diff)) {
    for (const symbol of graph.definitionsAt(path, lines)) out.push(symbol);
    if (out.length >= maxSymbols) break;
  }
  return out.slice(0, maxSymbols);
}
