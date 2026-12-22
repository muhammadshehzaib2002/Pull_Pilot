import { CallGraph } from './index';
import { changedSymbols } from './diff-symbols';
import { CALL_GRAPH_MAX_SYMBOLS, renderCallGraphSection } from './render';
import type { FactsCache, SourceFile } from './types';

/** Prompt section for the symbols a diff touches. Empty on any failure: the review proceeds without it. */
export function buildCallGraphSection(files: Iterable<SourceFile>, diff: string, cache?: FactsCache): string {
  try {
    const graph = new CallGraph(files, cache);
    const reports = changedSymbols(graph, diff, CALL_GRAPH_MAX_SYMBOLS * 2).map(symbol => graph.report(symbol));
    return renderCallGraphSection(reports);
  } catch { return ''; }
}
