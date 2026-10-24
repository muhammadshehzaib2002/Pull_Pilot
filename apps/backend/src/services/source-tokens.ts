export interface SourceToken { value: string; literal: boolean }

/** Small bounded lexer for static import declarations, not an executable parser. */
export function sourceTokens(source: string): { tokens: SourceToken[]; unsupported: boolean } {
  const tokens: SourceToken[] = []; let unsupported = false;
  for (let i = 0; i < source.length;) {
    if (source[i] === '\n') { tokens.push({ value: '\n', literal: false }); i++; continue; }
    if (/\s/.test(source[i])) { i++; continue; }
    if (source.startsWith('//', i)) { const end = source.indexOf('\n', i); i = end < 0 ? source.length : end; continue; }
    if (source.startsWith('/*', i)) {
      i += 2; let depth = 1;
      while (i < source.length && depth) {
        if (source.startsWith('/*', i)) { depth++; i += 2; }
        else if (source.startsWith('*/', i)) { depth--; i += 2; }
        else { if (source[i] === '\n') tokens.push({ value: '\n', literal: false }); i++; }
      }
      if (depth) unsupported = true;
      continue;
    }
    if (['"', "'", '`'].includes(source[i])) {
      const quote = source[i]; const triple = quote === '"' && source.startsWith('"""', i);
      const marker = triple ? '"""' : quote; i += marker.length; const start = i;
      while (i < source.length && !source.startsWith(marker, i)) i += source[i] === '\\' && quote !== '`' ? 2 : 1;
      const raw = source.slice(start, i); if (i >= source.length) unsupported = true;
      let value = raw;
      if (quote === '"' && !triple && raw.includes('\\')) {
        try { value = JSON.parse('"' + raw + '"'); } catch { unsupported = true; value = ''; }
      }
      tokens.push({ value, literal: true }); i += marker.length; continue;
    }
    const word = /^[A-Za-z_$][\w$]*/.exec(source.slice(i));
    tokens.push({ value: word?.[0] ?? source[i], literal: false }); i += word?.[0].length ?? 1;
  }
  return { tokens, unsupported };
}
