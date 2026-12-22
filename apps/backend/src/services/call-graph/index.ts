/**
 * Function-level call graph built from syntax alone (no type checker, no code execution).
 *
 * Callers are matched by name and import, so the result is evidence, not proof: dynamic calls, aliased
 * re-exports through packages and decorators are missed. Every hit carries how it was matched, and every
 * list reports when a cap cut it short. Files that cannot be parsed are skipped, never fatal.
 */
import { createHash } from 'node:crypto';
import { typescriptExtractor } from './typescript-extractor';
import type { CallerHit, Confidence, FactsCache, FileFacts, LanguageExtractor, SiblingHit, SourceFile, SymbolDef, SymbolReport, SymbolRef, TestHit } from './types';

export * from './types';

/** Register another language here; nothing else in the graph is language-specific. */
export const EXTRACTORS: LanguageExtractor[] = [typescriptExtractor];

export const CALL_GRAPH_LIMITS = { maxFileBytes: 256_000, maxFiles: 5000, callers: 12, tests: 8, siblings: 6, commonNameDefs: 4 } as const;

const TEST_PATH = /(^|\/)(__tests__|__mocks__|tests?|specs?|e2e|cypress)\/|\.(test|spec|e2e)\.[a-z]+$/i;
const NEUTRAL_SEGMENTS = new Set(['admin', 'admins', 'partner', 'partners', 'public', 'internal', 'user', 'users', 'v1', 'v2', 'v3', 'mobile', 'web', 'app']);
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];

export const isTestPath = (path: string) => TEST_PATH.test(path);

export function extractorFor(path: string): LanguageExtractor | undefined {
  const dot = path.lastIndexOf('.');
  const extension = dot < 0 ? '' : path.slice(dot).toLowerCase();
  return EXTRACTORS.find(extractor => extractor.extensions.includes(extension));
}

const EMPTY: FileFacts = { defs: [], uses: [], bindings: [], reExports: [], exportedNames: [], truncated: false };

export class CallGraph {
  readonly facts = new Map<string, FileFacts>();
  readonly skipped: string[] = [];
  /** Parsed from cache vs freshly; lets callers and tests prove the cache works. */
  stats = { parsed: 0, cached: 0 };
  private defsByName = new Map<string, Array<{ path: string; def: SymbolDef }>>();
  private resolvedImports = new Map<string, Map<string, string | undefined>>();

  constructor(files: Iterable<SourceFile>, cache?: FactsCache) {
    let count = 0;
    for (const { path, source } of files) {
      const extractor = extractorFor(path);
      if (!extractor) continue;
      if (++count > CALL_GRAPH_LIMITS.maxFiles || source.length > CALL_GRAPH_LIMITS.maxFileBytes) { this.skipped.push(path); continue; }
      const key = `${extractor.id}:${extractor.version}:${createHash('sha256').update(source).digest('hex')}`;
      let facts = cache?.get(key);
      if (facts) this.stats.cached++;
      else {
        try { facts = extractor.extract(path, source); } catch { this.skipped.push(path); continue; }
        this.stats.parsed++;
        cache?.set(key, facts);
      }
      this.facts.set(path, facts);
    }
    for (const [path, facts] of this.facts) for (const def of facts.defs) {
      const list = this.defsByName.get(def.name) ?? [];
      list.push({ path, def });
      this.defsByName.set(def.name, list);
    }
  }

  /** Definitions matching `name`, `Class.method` or `path:name`. */
  find(query: string): SymbolRef[] {
    const colon = query.indexOf(':');
    const path = colon > 0 ? query.slice(0, colon) : undefined;
    const name = colon > 0 ? query.slice(colon + 1) : query;
    const out: SymbolRef[] = [];
    for (const [file, facts] of this.facts) {
      if (path && file !== path) continue;
      for (const def of facts.defs) if (def.qualifiedName === name || (!name.includes('.') && def.name === name)) out.push(ref(file, def));
    }
    return out.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  }

  /** Innermost definitions whose lines overlap any of `lines` in `path`. */
  definitionsAt(path: string, lines: number[]): SymbolRef[] {
    const defs = this.facts.get(path)?.defs ?? [];
    const hit = defs.filter(def => lines.some(line => line >= def.line && line <= def.endLine));
    // A class that only overlaps because one of its methods did is noise next to that method.
    return hit.filter(def => !(def.kind === 'class' && hit.some(other => other !== def && other.kind === 'method'
      && other.qualifiedName.startsWith(`${def.name}.`)))).map(def => ref(path, def));
  }

  callers(symbol: SymbolRef): { hits: CallerHit[]; truncated: boolean } {
    const hits: CallerHit[] = [];
    for (const [path, facts] of this.facts) {
      if (isTestPath(path)) continue;
      for (const use of this.matches(path, facts, symbol)) {
        if (path === symbol.path && use.line >= symbol.line && use.line <= symbol.endLine && use.enclosing === symbol.qualifiedName) continue;
        hits.push({ path, line: use.line, kind: use.use.call ? 'call' : 'reference', confidence: use.confidence, ...(use.use.enclosing ? { in: use.use.enclosing } : {}) });
      }
    }
    return cap(sortHits(hits), CALL_GRAPH_LIMITS.callers);
  }

  tests(symbol: SymbolRef): { hits: TestHit[]; truncated: boolean } {
    const hits: TestHit[] = [];
    for (const [path, facts] of this.facts) {
      if (!isTestPath(path)) continue;
      const seen = new Set<number>();
      for (const use of this.matches(path, facts, symbol)) {
        if (seen.has(use.line)) continue;
        seen.add(use.line);
        hits.push({ path, line: use.line, confidence: use.confidence });
      }
    }
    // A test next to the file under test is the likeliest owner even when it only references the module.
    return cap(sortHits(hits), CALL_GRAPH_LIMITS.tests);
  }

  siblings(symbol: SymbolRef): { hits: SiblingHit[]; truncated: boolean } {
    const own = this.facts.get(symbol.path)?.defs.find(def => def.qualifiedName === symbol.qualifiedName && def.line === symbol.line);
    const candidates = (this.defsByName.get(symbol.qualifiedName.split('.').pop()!) ?? []).filter(item => item.path !== symbol.path && !isTestPath(item.path));
    const hits: SiblingHit[] = [];
    for (const { path, def } of candidates) {
      const reason: SiblingHit['reason'] | undefined = own && def.bodyHash === own.bodyHash && own.bodyLines >= 3 ? 'duplicate-body'
        : siblingKey(path) === siblingKey(symbol.path) ? 'parallel-route'
          : candidates.length <= CALL_GRAPH_LIMITS.commonNameDefs && def.exported === (own?.exported ?? def.exported) ? 'same-name' : undefined;
      if (reason) hits.push({ path, line: def.line, qualifiedName: def.qualifiedName, reason });
    }
    const rank = { 'duplicate-body': 0, 'parallel-route': 1, 'same-name': 2 } as const;
    return cap(hits.sort((a, b) => rank[a.reason] - rank[b.reason] || a.path.localeCompare(b.path)), CALL_GRAPH_LIMITS.siblings);
  }

  report(symbol: SymbolRef): SymbolReport {
    const callers = this.callers(symbol), tests = this.tests(symbol), siblings = this.siblings(symbol);
    return { symbol, callers: callers.hits, tests: tests.hits, siblings: siblings.hits,
      truncated: callers.truncated || tests.truncated || siblings.truncated };
  }

  /** Every use in `facts` that plausibly refers to `symbol`, with how sure the match is. */
  private *matches(path: string, facts: FileFacts, symbol: SymbolRef): Generator<{ use: FileFacts['uses'][number]; line: number; enclosing?: string; confidence: Confidence }> {
    const name = symbol.qualifiedName.split('.').pop()!;
    const isMember = symbol.kind === 'method';
    const sameName = this.defsByName.get(name)?.length ?? 0;
    const importsTarget = facts.bindings.some(binding => this.target(path, binding.specifier) === symbol.path);
    for (const use of facts.uses) {
      let confidence: Confidence | undefined;
      const binding = facts.bindings.find(item => item.local === (use.receiver ?? use.name));
      if (isMember) {
        if (use.name !== name || !use.receiver && !use.call) continue;
        confidence = path === symbol.path ? 'same-file' : importsTarget ? 'import' : sameName <= CALL_GRAPH_LIMITS.commonNameDefs ? 'name' : undefined;
      } else if (use.receiver && binding?.namespace) {
        if (use.name === name && this.resolveExport(this.target(path, binding.specifier), name) === symbol.path) confidence = 'import';
      } else if (!use.receiver) {
        const bound = facts.bindings.find(item => item.local === use.name && !item.namespace);
        if (bound) { if (bound.imported === name && this.resolveExport(this.target(path, bound.specifier), name) === symbol.path) confidence = 'import'; }
        else if (use.name === name) confidence = path === symbol.path ? 'same-file' : sameName === 1 && symbol.exported && !isLocalShadow(facts, name) ? 'name' : undefined;
      } else if (use.name === name && use.receiver !== 'this' && symbol.exported && sameName === 1 && importsTarget) confidence = 'import';
      if (confidence) yield { use, line: use.line, enclosing: use.enclosing, confidence };
    }
  }

  /** Follows `export { x } from` and `export *` barrels to the file that defines `name`. */
  private resolveExport(path: string | undefined, name: string, depth = 0): string | undefined {
    const facts = path ? this.facts.get(path) : undefined;
    if (!path || !facts || depth > 3) return undefined;
    if (facts.defs.some(def => def.name === name && def.exported) || name === 'default' && facts.defs.some(def => def.isDefault)) return path;
    for (const reExport of facts.reExports) {
      if (reExport.names !== '*' && !reExport.names.includes(name)) continue;
      const found = this.resolveExport(this.target(path, reExport.specifier), name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  /** Relative specifiers only; package and alias imports resolve to nothing and fall back to name matching. */
  private target(from: string, specifier: string): string | undefined {
    if (!specifier.startsWith('.')) return undefined;
    let cache = this.resolvedImports.get(from);
    if (!cache) this.resolvedImports.set(from, cache = new Map());
    if (cache.has(specifier)) return cache.get(specifier);
    const parts = from.split('/').slice(0, -1);
    for (const part of specifier.split('/')) {
      if (part === '..') parts.pop(); else if (part !== '.' && part !== '') parts.push(part);
    }
    const base = parts.join('/').replace(/\.(js|jsx|mjs|cjs)$/, '');
    const found = [parts.join('/'), base, ...RESOLVE_SUFFIXES.map(suffix => base + suffix)].find(candidate => this.facts.has(candidate));
    cache.set(specifier, found);
    return found;
  }
}

const ref = (path: string, def: SymbolDef): SymbolRef =>
  ({ path, qualifiedName: def.qualifiedName, line: def.line, endLine: def.endLine, kind: def.kind, exported: def.exported });

/** `src/controllers/admin/x.ts` and `src/controllers/x.ts` share a key: the same handler for another audience. */
const siblingKey = (path: string) => path.split('/').filter(part => !NEUTRAL_SEGMENTS.has(part.toLowerCase())).join('/');

const isLocalShadow = (facts: FileFacts, name: string) => facts.defs.some(def => def.name === name);

const sortHits = <T extends { path: string; line: number; confidence: Confidence }>(hits: T[]) => {
  const rank = { import: 0, 'same-file': 1, name: 2 } as const;
  return hits.sort((a, b) => rank[a.confidence] - rank[b.confidence] || a.path.localeCompare(b.path) || a.line - b.line);
};

function cap<T>(hits: T[], limit: number) { return { hits: hits.slice(0, limit), truncated: hits.length > limit }; }

export { EMPTY as EMPTY_FACTS };
