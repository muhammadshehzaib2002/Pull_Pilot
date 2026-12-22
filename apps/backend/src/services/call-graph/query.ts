import fs from 'node:fs';
import path from 'node:path';
import { CALL_GRAPH_LIMITS, CallGraph, extractorFor, type SourceFile, type SymbolReport } from './index';
import { changedSymbols } from './diff-symbols';
import { DiskFactsCache } from './disk-cache';

export type CallGraphAction = 'callers' | 'tests' | 'siblings' | 'changed';

/** Reads supported source files from a working tree. Unreadable, oversized or ignored files are skipped. */
export function readWorkspaceFiles(root: string, relativePaths: string[], isIgnored: (path: string) => boolean = () => false): SourceFile[] {
  const out: SourceFile[] = [];
  for (const relative of relativePaths) {
    if (!extractorFor(relative) || isIgnored(relative) || relative.split('/').some(part => part === 'node_modules')) continue;
    try {
      const absolute = path.join(root, relative);
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.size > CALL_GRAPH_LIMITS.maxFileBytes) continue;
      out.push({ path: relative, source: fs.readFileSync(absolute, 'utf8') });
    } catch { /* unreadable: skip */ }
  }
  return out;
}

/** Plain JSON for agents. `matches` is empty when the symbol is unknown; nothing here is a verdict. */
export function queryCallGraph(input: { files: SourceFile[]; action: CallGraphAction; symbol?: string; diff?: string; cacheFile?: string }) {
  const cache = input.cacheFile ? new DiskFactsCache(input.cacheFile) : undefined;
  const graph = new CallGraph(input.files, cache);
  cache?.save();
  const symbols = input.action === 'changed' ? changedSymbols(graph, input.diff ?? '') : graph.find(input.symbol ?? '');
  const reports = symbols.slice(0, 20).map((symbol): Partial<SymbolReport> & Pick<SymbolReport, 'symbol'> => {
    const full = graph.report(symbol);
    if (input.action === 'callers') return { symbol, callers: full.callers, truncated: full.truncated };
    if (input.action === 'tests') return { symbol, tests: full.tests, truncated: full.truncated };
    if (input.action === 'siblings') return { symbol, siblings: full.siblings, truncated: full.truncated };
    return full;
  });
  return {
    action: input.action, ...(input.symbol ? { query: input.symbol } : {}), matches: reports,
    coverage: { filesIndexed: graph.facts.size, filesSkipped: graph.skipped.length, freshlyParsed: graph.stats.parsed, fromCache: graph.stats.cached },
    note: 'Static name and import matching. Lists are capped; dynamic calls and non-TypeScript/JavaScript files are not covered.',
  };
}
