import type { SymbolReport } from './types';

export const CALL_GRAPH_MAX_CHARS = 3500;
export const CALL_GRAPH_MAX_SYMBOLS = 8;

/** Compact "callers / tests / siblings" block for the review prompt; hard-capped by `maxChars`. */
export function renderCallGraphSection(reports: SymbolReport[], maxChars = CALL_GRAPH_MAX_CHARS): string {
  const withFacts = reports.filter(report => report.callers.length || report.tests.length || report.siblings.length);
  if (!withFacts.length) return '';
  const header = '--- CALL GRAPH FACTS (static name/import matches in unchanged code; not inline anchors) ---\n'
    + 'Lists are capped and may miss dynamic calls; absence here is not evidence that nothing else calls or tests a symbol.\n';
  const footer = '--- END CALL GRAPH FACTS ---\n';
  let out = header;
  for (const report of withFacts.slice(0, CALL_GRAPH_MAX_SYMBOLS)) {
    const { symbol } = report;
    const lines = [`${symbol.qualifiedName} (${symbol.path}:${symbol.line})${report.truncated ? ' [lists capped]' : ''}`];
    if (report.callers.length) lines.push('  callers: ' + report.callers.map(hit => `${hit.path}:${hit.line}${hit.in ? ` in ${hit.in}` : ''}${hit.kind === 'reference' ? ' (reference)' : ''}${hit.confidence === 'name' ? ' (name match)' : ''}`).join('; '));
    if (report.tests.length) lines.push('  tests: ' + report.tests.map(hit => `${hit.path}:${hit.line}`).join('; '));
    if (report.siblings.length) lines.push('  siblings: ' + report.siblings.map(hit => `${hit.path}:${hit.line} ${hit.qualifiedName} (${hit.reason})`).join('; '));
    const block = lines.join('\n') + '\n';
    if (out.length + block.length + footer.length > maxChars) { out += '[further symbols omitted]\n'; break; }
    out += block;
  }
  return out.length + footer.length <= maxChars ? out + footer : '';
}
