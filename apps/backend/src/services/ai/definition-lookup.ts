/**
 * Finds where a named function, method or type is defined in a repository snapshot.
 *
 * Used when the reviewer or the verifier needs code the change calls but does not contain, for
 * example `Plugin::getAll()` in another PHP file. Matching is by per-language text patterns, so
 * it can miss unusual definitions or pick a same-named one; the result is context for a model,
 * never proof. Repository code is only read, never run. Reads and output are bounded.
 */
import type { SuppliedSource } from './context-prompt';

/** A symbol to find. `name` may be qualified: `Owner::member`, `Owner.member`, `Owner#member`, `Owner->member`. */
export interface SymbolRequest { name: string; file?: string }

/** Read access to one repository version. `preferredPaths` are searched first (changed files, their folders). */
export interface SourceReader {
  paths: string[];
  read(path: string): Promise<string | null>;
  preferredPaths?: string[];
}

export interface DefinitionExcerpt extends SuppliedSource { symbol: string }

export interface DefinitionLimits {
  /** File reads across the whole lookup. */
  maxReads: number;
  maxLinesPerExcerpt: number;
  maxExcerpts: number;
  /** Total excerpt text. */
  maxBytes: number;
}

export const DEFAULT_DEFINITION_LIMITS: DefinitionLimits = { maxReads: 40, maxLinesPerExcerpt: 80, maxExcerpts: 6, maxBytes: 24_000 };

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Splits `A::b`, `A.b`, `A#b`, `A->b` or `ns\A::b` into an owner type and a member; a bare name has no owner. */
export function parseSymbol(name: string): { owner?: string; member: string } | undefined {
  const parts = name.trim().replace(/\(\)$/, '').split(/::|->|#|\.|\\/).filter(Boolean);
  if (!parts.length || parts.length > 6 || !parts.every(part => IDENTIFIER.test(part))) return undefined;
  const member = parts.at(-1)!, owner = parts.at(-2);
  // `$this->read`, `self::x`, `this.y`: the receiver names no type to look for.
  return owner && !/^(?:\$.*|this|self|static|parent|super)$/.test(owner) ? { owner, member } : { member };
}

type Language = 'php' | 'ruby' | 'rust' | 'c' | 'csharp' | 'python' | 'go' | 'jvm' | 'js';
const LANGUAGE: Record<string, Language> = {
  '.php': 'php', '.rb': 'ruby', '.rs': 'rust', '.c': 'c', '.h': 'c', '.cc': 'c', '.cpp': 'c', '.cxx': 'c', '.hpp': 'c', '.hh': 'c',
  '.cs': 'csharp', '.py': 'python', '.pyi': 'python', '.go': 'go', '.java': 'jvm', '.kt': 'jvm', '.kts': 'jvm',
  '.ts': 'js', '.tsx': 'js', '.js': 'js', '.jsx': 'js', '.mjs': 'js', '.cjs': 'js', '.mts': 'js', '.cts': 'js',
};
export function languageOf(path: string): Language | undefined {
  const dot = path.lastIndexOf('.');
  return dot < 0 ? undefined : LANGUAGE[path.slice(dot).toLowerCase()];
}

const MODIFIERS = '(?:(?:public|private|protected|internal|static|final|abstract|virtual|override|async|sealed|extern|unsafe|new|partial|synchronized|native|default|readonly|inline|constexpr|const)\\s+)*';

/** Patterns for a type definition and for a function/method definition named `name`. */
function patterns(language: Language, name: string): { type: RegExp[]; member: RegExp[] } {
  const n = escape(name);
  switch (language) {
    case 'php': return { type: [new RegExp(`\\b(?:class|interface|trait|enum)\\s+${n}\\b`)],
      member: [new RegExp(`\\bfunction\\s+&?${n}\\s*\\(`)] };
    case 'ruby': return { type: [new RegExp(`^\\s*(?:class|module)\\s+(?:\\w+::)*${n}\\b`)],
      member: [new RegExp(`^\\s*def\\s+(?:self\\.)?${n}[\\s(?!=]|^\\s*def\\s+(?:self\\.)?${n}$`)] };
    case 'rust': return { type: [new RegExp(`\\b(?:struct|enum|trait|union|type)\\s+${n}\\b`), new RegExp(`\\bimpl(?:<[^>]*>)?\\s+(?:\\w+\\s+for\\s+)?${n}\\b`)],
      member: [new RegExp(`\\bfn\\s+${n}\\s*[<(]`), new RegExp(`\\bmacro_rules!\\s*${n}\\b`)] };
    case 'c': return { type: [new RegExp(`\\b(?:struct|class|union|enum)\\s+${n}\\b[^;]*$`), new RegExp(`\\btypedef\\b.*\\b${n}\\s*;`)],
      member: [new RegExp(`^(?!\\s*(?:return|if|while|for|switch|else)\\b)[\\w\\s\\*&:<>,~]*\\b(?:\\w+::)?${n}\\s*\\([^;]*$`), new RegExp(`^\\s*#\\s*define\\s+${n}\\b`)] };
    case 'csharp': return { type: [new RegExp(`\\b(?:class|struct|interface|record|enum)\\s+${n}\\b`)],
      member: [new RegExp(`^\\s*(?:\\[[^\\]]*\\]\\s*)*${MODIFIERS}(?!return\\b|new\\b|await\\b)[\\w<>\\[\\],.?]+(?:\\s+[\\w<>\\[\\],.?]+)?\\s+${n}\\s*(?:<[^>]*>)?\\s*\\([^;]*$`)] };
    case 'python': return { type: [new RegExp(`^\\s*class\\s+${n}\\b`)], member: [new RegExp(`^\\s*(?:async\\s+)?def\\s+${n}\\s*\\(`)] };
    case 'go': return { type: [new RegExp(`^type\\s+${n}\\b`)], member: [new RegExp(`^func\\s+(?:\\([^)]*\\)\\s*)?${n}\\s*[\\[(]`)] };
    case 'jvm': return { type: [new RegExp(`\\b(?:class|interface|enum|record|object)\\s+${n}\\b`)],
      member: [new RegExp(`\\bfun\\s+(?:<[^>]*>\\s*)?(?:[\\w.]+\\.)?${n}\\s*\\(`),
        new RegExp(`^\\s*(?:@\\w+(?:\\([^)]*\\))?\\s+)*${MODIFIERS}(?:<[^>]*>\\s+)?(?!return\\b|new\\b|throw\\b)[\\w<>\\[\\],.?]+\\s+${n}\\s*\\([^;]*$`)] };
    case 'js': return { type: [new RegExp(`\\b(?:class|interface|enum|type)\\s+${n}\\b`)],
      member: [new RegExp(`\\bfunction\\s*\\*?\\s*${n}\\s*[<(]`), new RegExp(`\\b(?:const|let|var)\\s+${n}\\s*(?::[^=]+)?=\\s*(?:async\\s+)?(?:function\\b|\\(|[A-Za-z_$][\\w$]*\\s*=>)`),
        new RegExp(`^\\s*${MODIFIERS}(?:get\\s+|set\\s+)?\\*?${n}\\s*(?:<[^>]*>)?\\s*\\(.*\\)\\s*(?::\\s*[^={]+)?\\{\\s*$`)] };
  }
}

/** The definition's lines: a brace block, an indented Python block or a Ruby `end`, capped. */
function extent(lines: string[], start: number, language: Language, maxLines: number): number {
  const last = Math.min(lines.length, start + maxLines) - 1;
  const indent = (line: string) => line.length - line.trimStart().length;
  if (language === 'python') {
    for (let i = start + 1; i <= last; i++) if (lines[i].trim() && indent(lines[i]) <= indent(lines[start])) return i - 1;
    return last;
  }
  if (language === 'ruby') {
    for (let i = start + 1; i <= last; i++) if (indent(lines[i]) === indent(lines[start]) && /^\s*end\b/.test(lines[i])) return i;
    return last;
  }
  let depth = 0, opened = false;
  for (let i = start; i <= last; i++) {
    // Strings and comments are not parsed; a cap bounds the cost of a miscount.
    for (const char of lines[i]) {
      if (char === '{') { depth++; opened = true; } else if (char === '}') depth--;
    }
    if (opened && depth <= 0) return i;
    if (!opened && i - start >= 3) return Math.min(last, start + 9);
    if (!opened && language === 'c' && /;\s*$/.test(lines[i])) return i;
  }
  return last;
}

const BASE_TYPE = [/\bextends\s+\\?([A-Za-z_][\w\\.]*)/, /^\s*class\s+[\w:]+\s*<\s*([A-Z][\w:]*)/,
  /^\s*class\s+\w+\s*\(\s*([A-Za-z_][\w.]*)/, /\b(?:class|struct|record)\s+\w+(?:<[^>]*>)?\s*:\s*(?:public\s+|private\s+|protected\s+)?([A-Za-z_][\w.:]*)/];
/** The first base type named on a type definition's opening lines, without namespace. */
function baseType(lines: string[], index: number): string | undefined {
  for (const line of lines.slice(index, index + 3)) for (const pattern of BASE_TYPE) {
    const match = pattern.exec(line);
    if (match) return match[1].split(/\\|::|\./).filter(Boolean).at(-1);
  }
  return undefined;
}

const stem = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\..*$/, '').replace(/[_-]/g, '').toLowerCase();

/** Bounded definition search; returns excerpts in request order, at most one per symbol. */
export async function lookupDefinitions(symbols: SymbolRequest[], reader: SourceReader,
  limits: Partial<DefinitionLimits> = {}): Promise<DefinitionExcerpt[]> {
  const limit = { ...DEFAULT_DEFINITION_LIMITS, ...limits };
  const known = new Set(reader.paths);
  const cache = new Map<string, string[] | null>();
  let reads = 0, bytes = 0;
  const load = async (path: string): Promise<string[] | null> => {
    if (cache.has(path)) return cache.get(path)!;
    if (reads >= limit.maxReads) return null;
    reads++;
    let text: string | null = null;
    try { text = await reader.read(path); } catch { text = null; }
    const lines = text === null ? null : text.replace(/\r\n?/g, '\n').split('\n');
    cache.set(path, lines);
    return lines;
  };
  const supported = reader.paths.filter(path => languageOf(path));
  const preferred = (reader.preferredPaths ?? []).filter(path => known.has(path) && languageOf(path));
  const byStem = (name: string) => supported.filter(path => stem(path) === name.replace(/[_-]/g, '').toLowerCase());
  const find = (lines: string[], path: string, expressions: (p: ReturnType<typeof patterns>) => RegExp[], name: string) => {
    const language = languageOf(path)!;
    const tests = expressions(patterns(language, name));
    const index = lines.findIndex(line => line.length < 400 && tests.some(test => test.test(line)));
    return index < 0 ? undefined : { index, language };
  };
  type Hit = { path: string; lines: string[]; index: number; language: Language };
  /** Follows `extends`/`<`/`:` up to two base types; bases are searched by file name, then in the subclass's folder. */
  const inherited = async (from: Hit, member: string): Promise<Hit | undefined> => {
    let current = from;
    for (let depth = 0; depth < 2; depth++) {
      const base = baseType(current.lines, current.index);
      if (!base) return undefined;
      const folder = current.path.slice(0, current.path.lastIndexOf('/') + 1);
      const near = supported.filter(path => path.startsWith(folder) && !path.slice(folder.length).includes('/'));
      const similar = near.filter(path => stem(path).length >= 3 && base.toLowerCase().startsWith(stem(path)));
      let next: Hit | undefined;
      for (const path of new Set([...byStem(base), ...similar, ...near])) {
        const lines = await load(path);
        const type = lines ? find(lines, path, p => p.type, base) : undefined;
        if (lines && type) { next = { path, lines, ...type }; break; }
      }
      if (!next) return undefined;
      const found = find(next.lines, next.path, p => p.member, member);
      if (found) return { path: next.path, lines: next.lines, ...found };
      current = next;
    }
    return undefined;
  };
  const out: DefinitionExcerpt[] = [];
  const seen = new Set<string>();
  for (const request of symbols) {
    if (out.length >= limit.maxExcerpts || bytes >= limit.maxBytes) break;
    const symbol = parseSymbol(request.name);
    if (!symbol) continue;
    const hinted = request.file ? supported.filter(path => path === request.file || path.endsWith('/' + request.file!.replace(/^\/+/, ''))) : [];
    // Owner files first (class-per-file is common), then hints, preferred files and same-named files.
    const ordered = [...new Set([...hinted, ...(symbol.owner ? byStem(symbol.owner) : []), ...preferred, ...byStem(symbol.member)])];
    let hit: { path: string; lines: string[]; index: number; language: Language } | undefined;
    for (const path of ordered) {
      const lines = await load(path);
      if (!lines) continue;
      const member = find(lines, path, p => p.member, symbol.member) ?? find(lines, path, p => p.type, symbol.member);
      if (member) { hit = { path, lines, ...member }; break; }
      // A known owner with no matching member: look in its base types, else show the owner's own definition.
      const owner = symbol.owner && byStem(symbol.owner).includes(path) ? find(lines, path, p => p.type, symbol.owner) : undefined;
      if (owner) { hit = await inherited({ path, lines, ...owner }, symbol.member) ?? { path, lines, ...owner }; break; }
    }
    if (!hit) continue;
    const end = extent(hit.lines, hit.index, hit.language, limit.maxLinesPerExcerpt);
    const key = `${hit.path}:${hit.index}`;
    if (seen.has(key)) continue;
    let content = hit.lines.slice(hit.index, end + 1).join('\n');
    const room = limit.maxBytes - bytes;
    if (Buffer.byteLength(content, 'utf8') > room) {
      // Keep whole lines only, so every supplied line can still be cited exactly.
      const kept: string[] = [];
      for (const line of hit.lines.slice(hit.index, end + 1)) {
        if (Buffer.byteLength([...kept, line].join('\n'), 'utf8') > room) break;
        kept.push(line);
      }
      if (!kept.length) break;
      content = kept.join('\n');
    }
    seen.add(key);
    bytes += Buffer.byteLength(content, 'utf8');
    out.push({ symbol: request.name, path: hit.path, startLine: hit.index + 1, content, side: 'head' });
  }
  return out;
}
