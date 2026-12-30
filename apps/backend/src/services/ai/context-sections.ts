import type ts from 'typescript';

// Loaded on first use: the CLI's keyless commands import this module without TypeScript installed.
let compiler: typeof ts | undefined;
const typescript = (): typeof ts => (compiler ??= require('typescript') as typeof ts);

interface SourceFile { path: string; content: string }
interface Section { start: number; end: number; names: Set<string>; identifiers: Set<string> }
interface Parsed { content: string; path: string; lines: string[]; sections: Section[] }
interface Range { start: number; end: number }
const cache = new WeakMap<SourceFile, Parsed>();
const OMITTED = '... [truncated to fit context budget; omitted lines are not supplied]\n';
const MAX_SECTIONS = 4096;
const UNRELATED_HEAD_CHARS = 2000;

/** Lexical relevance only. Comments/strings cannot nominate symbols, and a
 * matching identifier does not establish a call relationship or correctness. */
export function contextIdentifiers(source: string): Set<string> {
  const ts = typescript();
  const result = new Set<string>();
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.Identifier) {
      const name = scanner.getTokenText().toLowerCase();
      if (name.length >= 3 && name.length <= 100) result.add(name);
      if (result.size >= 512) break;
    }
  }
  return result;
}

/** Code-shaped names: case humps, an inner underscore, letters with digits, or a very long name.
 * Plain words such as "status" or "configuration" appear in unrelated prose and code alike. */
const distinctive = (name: string) => /[a-z][A-Z]/.test(name) || /[A-Za-z0-9]_[A-Za-z0-9]/.test(name)
  || (name.length >= 7 && /[0-9]/.test(name)) || name.length >= 16;

/** The changed lines' code-shaped identifiers, lowercased. Comments and strings cannot nominate them. */
export function distinctiveIdentifiers(source: string): Set<string> {
  const ts = typescript();
  const result = new Set<string>();
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token !== ts.SyntaxKind.Identifier) continue;
    const name = scanner.getTokenText();
    if (name.length <= 100 && distinctive(name)) result.add(name.toLowerCase());
    if (result.size >= 512) break;
  }
  return result;
}

const fileNames = new WeakMap<SourceFile, { content: string; names: Set<string> }>();
/** True when one of `names` appears as an identifier in the file. Lexical only: it shows a
 * possible relationship to the change, not a call, and it never executes repository code. */
export function sharesName(file: SourceFile, names: ReadonlySet<string>): boolean {
  const ts = typescript();
  let cached = fileNames.get(file);
  if (cached?.content !== file.content) {
    const found = new Set<string>();
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, file.content);
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
      if (token === ts.SyntaxKind.Identifier) found.add(scanner.getTokenText().toLowerCase());
    }
    cached = { content: file.content, names: found };
    fileNames.set(file, cached);
  }
  for (const name of names) if (cached.names.has(name)) return true;
  return false;
}

function parse(file: SourceFile): Parsed {
  const ts = typescript();
  const previous = cache.get(file);
  if (previous?.content === file.content && previous.path === file.path) return previous;
  const lines = file.content.split(/\r?\n/);
  const parsed: Parsed = { content: file.content, path: file.path, lines, sections: [] };
  // Unsupported sources or parser failures retain a whole-line prefix fallback.
  if (/\.[cm]?[jt]sx?$/i.test(file.path) && file.content.length <= 256_000) {
    try {
      const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, false);
      // Git/source citations count LF-delimited lines. TypeScript also counts
      // bare CR and Unicode separators, so its own line map is unsuitable here.
      const starts = [0];
      for (let i = 0; i < file.content.length; i++) if (file.content[i] === '\n') starts.push(i + 1);
      const lineAt = (position: number) => {
        let low = 0, high = starts.length - 1;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (starts[middle] <= position) low = middle;
          else high = middle - 1;
        }
        return low;
      };
      const visit = (node: ts.Node, depth: number) => {
        if (depth > 32 || parsed.sections.length >= MAX_SECTIONS) return;
        const named = node as ts.Node & { name?: ts.Node };
        if ((ts.isStatement(node) && !ts.isBlock(node) && !ts.isImportDeclaration(node))
            || ts.isMethodDeclaration(node) || ts.isPropertySignature(node)) {
          let position = node.getFullStart();
          while (position < node.getEnd() && /\s/.test(file.content[position])) position++;
          let start = lineAt(position);
          const end = lineAt(Math.max(node.getStart(source), node.getEnd() - 1));
          while (start < end && !lines[start].trim()) start++;
          const names = contextIdentifiers(named.name?.getText(source) ?? '');
          if (ts.isVariableStatement(node)) {
            for (const decl of node.declarationList.declarations) {
              for (const name of contextIdentifiers(decl.name.getText(source))) names.add(name);
            }
          }
          parsed.sections.push({ start, end, names, identifiers: contextIdentifiers(node.getText(source)) });
        }
        ts.forEachChild(node, child => visit(child, depth + 1));
      };
      visit(source, 0);
    } catch {
      // Source parsing is optional context enrichment, never a review failure.
      parsed.sections = [];
    }
  }
  cache.set(file, parsed);
  return parsed;
}

function merge(ranges: Range[]): Range[] {
  const result: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = result[result.length - 1];
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else result.push({ ...range });
  }
  return result;
}

/** Select complete declarations (including their documentation), then bounded
 * windows if a declaration is too large. Every emitted line keeps its original
 * coordinate. No parsing, selection or cache operation executes repository code. */
export function selectRelatedSections(file: SourceFile, focus: ReadonlySet<string>, budget: number) {
  // A file that uses none of the changed names gets a short head (imports, declarations), not a full share.
  if (focus.size && !sharesName(file, focus)) budget = Math.min(budget, UNRELATED_HEAD_CHARS);
  const { lines, sections } = parse(file);
  const render = (ranges: Range[]) => {
    let next = 0, text = '';
    for (const { start, end } of ranges) {
      if (start > next) text += `... [lines ${next + 1}-${start} omitted]\n`;
      for (let i = start; i <= end; i++) text += `${i + 1}: ${lines[i]}\n`;
      next = end + 1;
    }
    if (next < lines.length) text += OMITTED;
    return text;
  };
  const whole = [{ start: 0, end: lines.length - 1 }];
  // Avoid constructing a numbered copy of an oversized file on every fit probe.
  if (file.content.length <= budget) {
    const text = render(whole);
    if (text.length <= budget) return { text, excerpts: [{ startLine: 1, content: lines.join('\n') }] };
  }
  const overlap = (tokens: Set<string>) => [...tokens].filter(name => focus.has(name)).length;
  const ranked = sections.map(section => ({ ...section,
    score: overlap(section.names) * 100 + Math.min(30, overlap(section.identifiers)),
  })).filter(section => section.score > 0)
    .sort((a, b) => b.score - a.score || (a.end - a.start) - (b.end - b.start) || a.start - b.start);
  let selected: Range[] = [];
  const add = (range: Range) => {
    const candidate = merge([...selected, range]);
    if (render(candidate).length > budget) return false;
    selected = candidate;
    return true;
  };
  for (const section of ranked) add(section);
  if (!selected.length && ranked.length) {
    // A large function/test may not fit. Keep a complete-line window around
    // relevant uses, rather than arbitrarily slicing its first characters.
    for (const section of ranked.slice(0, 8)) {
      let windows = 0;
      for (let i = section.start; i <= section.end && windows < 8; i++) {
        if (!overlap(contextIdentifiers(lines[i]))) continue;
        add({ start: Math.max(section.start, i - 4), end: Math.min(section.end, i + 6) });
        windows++;
      }
    }
  }
  // Languages without parsed sections (Python, C#, PHP, Go, ...): complete-line windows around
  // the lines that use changed names, most matches first, instead of the start of the file.
  if (!selected.length && !sections.length && focus.size) {
    const hits = lines.map((line, index) => ({ index, score: overlap(contextIdentifiers(line)) }))
      .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 16);
    for (const hit of hits) add({ start: Math.max(0, hit.index - 4), end: Math.min(lines.length - 1, hit.index + 6) });
  }
  // Fall back to source order if no relevant section fits. Whole lines only:
  // partial physical lines must never become apparently valid citations.
  if (!selected.length) {
    let length = 0;
    for (let end = 0; end < lines.length; end++) {
      const lineCost = String(end + 1).length + 2 + lines[end].length + 1;
      if (length + lineCost + (end < lines.length - 1 ? OMITTED.length : 0) > budget) break;
      length += lineCost;
      selected = [{ start: 0, end }];
    }
  }
  const text = selected.length ? render(selected) : budget >= OMITTED.length ? OMITTED : '';
  return { text, excerpts: selected.map(({ start, end }) => ({ startLine: start + 1, content: lines.slice(start, end + 1).join('\n') })) };
}
