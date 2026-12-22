/** Language-neutral facts about one file. Adding a language means writing one LanguageExtractor. */
export type SymbolKind = 'function' | 'method' | 'class';

export interface SymbolDef {
  name: string;
  /** `Class.method` for members, otherwise the name. */
  qualifiedName: string;
  kind: SymbolKind;
  line: number;
  endLine: number;
  exported: boolean;
  isDefault: boolean;
  /** Hash of the whitespace-free body; equal hashes mean a copied implementation. */
  bodyHash: string;
  bodyLines: number;
}

export interface UseSite {
  /** Called or referenced name. For `a.b()` this is `b`. */
  name: string;
  receiver?: string;
  line: number;
  call: boolean;
  /** Qualified name of the innermost enclosing definition, if any. */
  enclosing?: string;
}

export interface ImportBinding { local: string; imported: string; specifier: string; namespace: boolean }
export interface ReExport { specifier: string; names: string[] | '*' }

/** Facts that depend only on file content, so they can be cached by content hash. */
export interface FileFacts {
  defs: SymbolDef[];
  uses: UseSite[];
  bindings: ImportBinding[];
  reExports: ReExport[];
  /** Names listed in `export { a, b }`. */
  exportedNames: string[];
  truncated: boolean;
}

export interface LanguageExtractor {
  id: string;
  /** Bump when the extraction output changes, so stale cache entries are ignored. */
  version: number;
  extensions: readonly string[];
  extract(path: string, source: string): FileFacts;
}

export interface FactsCache {
  get(key: string): FileFacts | undefined;
  set(key: string, facts: FileFacts): void;
}

export interface SourceFile { path: string; source: string }

export type Confidence = 'same-file' | 'import' | 'name';

export interface CallerHit { path: string; line: number; in?: string; kind: 'call' | 'reference'; confidence: Confidence }
export interface TestHit { path: string; line: number; confidence: Confidence }
export interface SiblingHit { path: string; line: number; qualifiedName: string; reason: 'parallel-route' | 'duplicate-body' | 'same-name' }
export interface SymbolRef { path: string; qualifiedName: string; line: number; endLine: number; kind: SymbolKind; exported: boolean }

export interface SymbolReport {
  symbol: SymbolRef;
  callers: CallerHit[];
  tests: TestHit[];
  siblings: SiblingHit[];
  /** True when a list was cut by its cap, so absence from the list is not proof. */
  truncated: boolean;
}
