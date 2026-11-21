/**
 * Related files for changed code in languages without import resolution: the files that define what the
 * change calls. A PHP change calling `Plugin::getAll()` cannot be judged without knowing what `getAll()`
 * returns, and no import line leads there.
 *
 * Selection is by name (see called-symbols.ts and ai/definition-lookup.ts), so a pick can be a same-named
 * definition; the reason given to the model says how the file was found. Reads and output are bounded,
 * and a failed read only means fewer files.
 */
import type { ContextFile } from './ai/context-prompt';
import { lookupDefinitions } from './ai/definition-lookup';
import { calledSymbols, nameLookupLanguage, MAX_CALLED_SYMBOLS } from './called-symbols';
import { RepositoryContextCache } from './repository-context-cache.service';
import { CONTEXT_MAX_FILE_BYTES } from '../utils/constants';

export const DEFINITION_MAX_READS = 40;
/** Whole defining files can be large; the prompt renderer trims further, this bounds what is carried. */
export const DEFINITION_MAX_BYTES = 2 * CONTEXT_MAX_FILE_BYTES;

/** Same directory and size policy as import-graph candidates; only the accepted languages differ. */
export function isDefinitionCandidate(path: string, size: number): boolean {
  // isContextCandidate also checks the extension against the import-graph set, so it is asked about the
  // same path with a supported extension to apply its directory and size rules unchanged.
  return Boolean(nameLookupLanguage(path)) && RepositoryContextCache.isContextCandidate(path.replace(/\.[^./]+$/, '.ts'), size);
}

export interface DefinitionContextInput {
  diff: string;
  /** Changed files in a name-lookup language, present at head. */
  changedPaths: string[];
  /** Readable files at head that may hold a definition (ignore and candidate policy already applied). */
  paths: string[];
  /** Whole-file read; null when unavailable. Failures must already be recorded by the caller. */
  read(path: string): Promise<string | null>;
  /** File slots left after import-based context. */
  maxFiles: number;
  maxSymbols?: number;
  maxReads?: number;
  maxBytes?: number;
}

export async function definitionContextFiles(input: DefinitionContextInput): Promise<{ files: ContextFile[]; dropped: string[] }> {
  if (input.maxFiles <= 0 || !input.changedPaths.length) return { files: [], dropped: [] };
  const symbols = calledSymbols(input.diff, input.changedPaths, input.maxSymbols ?? MAX_CALLED_SYMBOLS);
  if (!symbols.length) return { files: [], dropped: [] };
  // A PHP call is defined in PHP: keep the search inside the changed files' languages.
  const languages = new Set(input.changedPaths.map(nameLookupLanguage));
  const paths = input.paths.filter(path => languages.has(nameLookupLanguage(path)));
  const changed = new Set(input.changedPaths);
  const dirs = new Set(input.changedPaths.map(path => path.slice(0, path.lastIndexOf('/') + 1)));
  // The changed files come first, so a helper defined in the change is found there and not added.
  const preferredPaths = [...input.changedPaths,
    ...paths.filter(path => !changed.has(path) && dirs.has(path.slice(0, path.lastIndexOf('/') + 1)))];
  const texts = new Map<string, string | null>();
  const read = async (path: string) => {
    if (!texts.has(path)) texts.set(path, await input.read(path).catch(() => null));
    return texts.get(path)!;
  };
  // Only each hit's path is used; the whole file is supplied, so excerpts stay one line.
  const hits = await lookupDefinitions(symbols, { paths, read, preferredPaths },
    { maxReads: input.maxReads ?? DEFINITION_MAX_READS, maxExcerpts: symbols.length, maxLinesPerExcerpt: 1, maxBytes: Number.MAX_SAFE_INTEGER });
  const defined = new Map<string, string[]>();
  for (const hit of hits) {
    if (changed.has(hit.path)) continue;
    defined.set(hit.path, [...(defined.get(hit.path) ?? []), hit.symbol]);
  }
  const files: ContextFile[] = [], dropped: string[] = [];
  let bytes = 0;
  for (const [path, names] of defined) {
    const content = texts.get(path);
    const size = content ? Buffer.byteLength(content, 'utf8') : 0;
    if (!content || files.length >= input.maxFiles || bytes + size > (input.maxBytes ?? DEFINITION_MAX_BYTES)) { dropped.push(path); continue; }
    bytes += size;
    files.push({ path, content, hops: 1,
      reasons: [`defines ${names.map(name => `\`${name}\``).join(', ')}, called in the change (matched by name, not by import)`] });
  }
  return { files, dropped };
}
