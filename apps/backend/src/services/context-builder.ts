import picomatch from 'picomatch';
import type { GitHubService, RepoTreeEntry } from './github.service';
import { RepositoryContextCache } from './repository-context-cache.service';
import { selectContextFiles } from './context-retrieval.service';
import { buildFileIndex, parsePathAliases, type PathAliases } from './import-graph.service';
import { resolveContextImport } from './language-imports';
import { buildImportIndex, RepositoryImportCache, type ImportCache, type IndexLimits } from './repository-import-index.service';
import { withContextSignal, type ContextDiscovery, type DiscoveryReason } from './context-discovery-types';
import type { ContextConfig } from './config.service';
import type { ReviewContext } from './ai/context-prompt';
import { CONTEXT_MAX_FILE_BYTES, CONTEXT_SOURCE_EXTENSIONS } from '../utils/constants';
import { changedSourceContext } from './changed-source-context';
import { buildCallGraphSection } from './call-graph/section';
import { definitionContextFiles, isDefinitionCandidate } from './definition-context';

const TSCONFIG_PATHS = ['tsconfig.json', 'packages/tsconfig.json'];

export interface BuildReviewContextInput {
  ghService: GitHubService;
  owner: string;
  repo: string;
  repositoryId: string;
  headSha: string;
  changedPaths: string[];
  /** Filtered diff; enables bounded exact-head source in addition to neighbors. */
  diff?: string;
  config: ContextConfig;
  ignore?: string[];
  signal?: AbortSignal;
  cache?: Pick<RepositoryContextCache, 'get' | 'put'>;
  importCache?: ImportCache;
  indexLimits?: Partial<IndexLimits>;
}

/** Discover relationships first; source bodies are not a prerequisite for selection. */
export async function buildReviewContext(input: BuildReviewContextInput): Promise<ReviewContext | undefined> {
  const { ghService, owner, repo, repositoryId, headSha, config } = input;
  if (!config.enabled || !input.changedPaths.length) return undefined;
  const start = Date.now();
  input.signal?.throwIfAborted();
  const store = input.cache ?? new RepositoryContextCache();
  const ignored = picomatch(input.ignore ?? [], { dot: true });
  const reasons = new Set<DiscoveryReason>();
  let discovery: ContextDiscovery = { version: 1, status: 'UNAVAILABLE', headSha,
    eligibleFiles: 0, indexedFiles: 0, missingFiles: 0, selectedFiles: 0,
    importCacheHits: 0, sourceCacheHits: 0, downloads: 0, downloadedBytes: 0, elapsedMs: 0, reasons: [] };
  let treeTruncated = false;
  let changedSource: ReviewContext['changedSource'];
  let changedSourceIncomplete = false;
  let callGraph = '';
  const ioSignal = () => input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
  const finish = (files: ReviewContext['files'], droppedPaths: string[] = []): ReviewContext => {
    discovery.selectedFiles = files.length;
    discovery.elapsedMs = Date.now() - start;
    discovery.reasons = [...new Set([...discovery.reasons, ...reasons])];
    if (discovery.status !== 'UNAVAILABLE' && discovery.reasons.length) discovery.status = 'PARTIAL';
    return { files, droppedPaths, treeTruncated, incomplete: discovery.status !== 'COMPLETE', discovery,
      ...(changedSource ? { changedSource, changedSourceIncomplete } : {}), ...(callGraph ? { callGraph } : {}) };
  };
  try {
    const treeSignal = ioSignal();
    const tree = await withContextSignal(ghService.getTree(owner, repo, headSha, treeSignal), treeSignal);
    if (!tree) { reasons.add('TREE_UNAVAILABLE'); return finish([]); }
    treeTruncated = tree.truncated;
    if (tree.truncated) reasons.add('TREE_TRUNCATED');
    const files = tree.files.filter(file => !ignored(file.path)
      && file.mode !== '120000' && file.mode !== '160000'
      && RepositoryContextCache.isContextCandidate(file.path, file.size));
    const byPath = new Map(files.map(file => [file.path, file]));
    const changed = input.changedPaths.filter(path => byPath.has(path));
    const supportedChange = (path: string) => CONTEXT_SOURCE_EXTENSIONS.has(path.slice(path.lastIndexOf('.')).toLowerCase());
    if (input.changedPaths.some(path => supportedChange(path) && !ignored(path) && !byPath.has(path))) reasons.add('MISSING_CHANGED_FILE');
    // Languages the import graph cannot resolve get related files by called name instead.
    const lookupByPath = new Map(tree.files.filter(file => !ignored(file.path) && file.mode !== '120000' && file.mode !== '160000'
      && isDefinitionCandidate(file.path, file.size)).map(file => [file.path, file]));
    const lookupChanged = input.changedPaths.filter(path => lookupByPath.has(path));
    if (!changed.length && !lookupChanged.length) { discovery.eligibleFiles = files.length; discovery.missingFiles = files.length; return finish([]); }
    // Name matches are weaker than resolved imports, so coverage for these files is never COMPLETE.
    if (lookupChanged.length) reasons.add('UNSUPPORTED_RESOLUTION');

    let aliases: PathAliases | null = null;
    let index: Pick<Awaited<ReturnType<typeof buildImportIndex>>, 'imports' | 'contents'> = { imports: new Map(), contents: new Map() };
    if (changed.length) {
      aliases = await readPathAliases(input, tree.files, ignored, reasons, ioSignal);
      const built = await buildImportIndex({ ghService, owner, repo, repositoryId, headSha,
        files, changedPaths: changed, sourceCache: store, importCache: input.importCache ?? new RepositoryImportCache(),
        signal: input.signal, limits: input.indexLimits });
      index = built;
      discovery = built.coverage;
    } else {
      // No changed file the import graph parses: nothing was indexed, which the counters must say.
      discovery = { ...discovery, status: 'PARTIAL', eligibleFiles: files.length, missingFiles: files.length };
    }

    /** Indexed source, then the encrypted cache, then a bounded download that refills the cache. */
    const readSource = async (file: RepoTreeEntry, signal: AbortSignal, counted = false): Promise<string | null> => {
      let content = index.contents.get(file.path) ?? null;
      try {
        if (content === null) {
          content = await withContextSignal(store.get(repositoryId, file.blobSha), signal);
          if (counted && content !== null) discovery.sourceCacheHits++;
        }
        if (content === null && !signal.aborted) {
          if (counted) discovery.downloads++;
          content = await withContextSignal(ghService.getBlob(owner, repo, file.blobSha, signal, CONTEXT_MAX_FILE_BYTES), signal);
          if (counted && content !== null) discovery.downloadedBytes += Buffer.byteLength(content, 'utf8');
          if (content !== null && !signal.aborted) await withContextSignal(store.put(repositoryId, file.blobSha, file.path, content), signal).catch(() => {});
        }
      } catch { reasons.add('CONTENT_UNAVAILABLE'); }
      if (content === null || Buffer.byteLength(content, 'utf8') > CONTEXT_MAX_FILE_BYTES) {
        reasons.add('CONTENT_UNAVAILABLE'); return null;
      }
      return content;
    };

    const changedBudget = input.diff ? Math.min(4, Math.max(1, Math.floor(config.max_files / 3))) : 0;
    // The import index holds only the languages it parses; changed files in other languages are read here.
    const lookupContents = new Map<string, string>();
    const changedSignal = ioSignal();
    for (const path of input.diff ? lookupChanged.slice(0, changedBudget) : []) {
      input.signal?.throwIfAborted();
      const content = await readSource(lookupByPath.get(path)!, changedSignal, true);
      if (content !== null) lookupContents.set(path, content);
    }
    const sourceContext = input.diff ? changedSourceContext(input.diff,
      lookupContents.size ? new Map([...index.contents, ...lookupContents]) : index.contents,
      lookupChanged.length ? [...changed, ...lookupChanged] : changed, changedBudget) : undefined;
    changedSource = sourceContext?.excerpts;
    changedSourceIncomplete = sourceContext?.incomplete ?? false;
    // Ignored targets do not contribute edges, but are not resolution failures.
    const resolutionPaths = buildFileIndex(tree.files.filter(file => RepositoryContextCache.isContextCandidate(file.path, 0)).map(file => file.path));
    for (const [path, entry] of index.imports) for (const specifier of entry.specifiers) {
      if (resolveContextImport(specifier, path, resolutionPaths, aliases, index.imports).unsupported) reasons.add('UNRESOLVED_IMPORT');
    }
    if (changed.some(path => path.endsWith('.go')) && tree.files.some(file => file.path.endsWith('go.work'))) reasons.add('UNSUPPORTED_RESOLUTION');
    const relatedBudget = Math.max(0, config.max_files - (sourceContext?.fileCount ?? 0));
    const walk = !changed.length ? { candidates: [], dropped: [] } : selectContextFiles({ changedPaths: changed, contents: index.contents,
      indexedImports: index.imports, allPaths: files.map(file => file.path), aliases,
      resolutionPaths: [...resolutionPaths.keys()],
      maxHops: config.max_hops, maxFiles: relatedBudget });
    const selected: ReviewContext['files'] = [];
    const contentSignal = ioSignal();
    for (let i = 0; i < walk.candidates.length; i += 4) {
      input.signal?.throwIfAborted();
      if (contentSignal.aborted) { reasons.add('CONTENT_UNAVAILABLE'); break; }
      const batch = await Promise.all(walk.candidates.slice(i, i + 4).map(async candidate => {
        const content = await readSource(byPath.get(candidate.path)!, contentSignal);
        return content === null ? null : { path: candidate.path, content, reasons: candidate.reasons, hops: candidate.hops };
      }));
      selected.push(...batch.filter((file): file is NonNullable<typeof file> => file !== null));
    }
    input.signal?.throwIfAborted();
    // Called-name matches rank after import relationships and only fill the slots those left.
    const lookupSignal = ioSignal();
    const definitions = input.diff && lookupChanged.length ? await definitionContextFiles({
      diff: input.diff, changedPaths: lookupChanged, paths: [...lookupByPath.keys()],
      read: path => lookupContents.has(path) ? Promise.resolve(lookupContents.get(path)!)
        : readSource(lookupByPath.get(path)!, lookupSignal, true),
      maxFiles: relatedBudget - walk.candidates.length }) : { files: [], dropped: [] };
    input.signal?.throwIfAborted();
    if (lookupSignal.aborted) reasons.add('DEADLINE');
    // Facts come only from files this review already read (changed, imported and selected), so no extra downloads.
    if (input.diff) callGraph = buildCallGraphSection([...index.contents, ...lookupContents,
      ...selected.map(file => [file.path, file.content] as [string, string])].map(([path, source]) => ({ path, source })), input.diff);
    return finish([...selected, ...definitions.files], [...walk.dropped.map(file => file.path), ...definitions.dropped]);
  } catch {
    input.signal?.throwIfAborted();
    reasons.add('TREE_UNAVAILABLE');
    return finish([]);
  }
}

/** Root tsconfig path aliases, disclosing configurations the resolver does not follow. */
async function readPathAliases(input: BuildReviewContextInput, tree: RepoTreeEntry[], ignored: (path: string) => boolean,
  reasons: Set<DiscoveryReason>, ioSignal: () => AbortSignal): Promise<PathAliases | null> {
  const { ghService, owner, repo, headSha } = input;
  let aliases: PathAliases | null = null;
  const aliasSignal = ioSignal();
  for (const path of TSCONFIG_PATHS.filter(path => !ignored(path))) {
    input.signal?.throwIfAborted();
    try {
      const raw = await withContextSignal(ghService.getFileContent(owner, repo, path, headSha, aliasSignal), aliasSignal);
      if (raw === null) continue;
      const parsed = JSON.parse(raw);
      if (parsed.extends || parsed.references || parsed.compilerOptions?.baseUrl && !parsed.compilerOptions?.paths) reasons.add('UNSUPPORTED_RESOLUTION');
      if (parsed.compilerOptions?.paths && Object.keys(parsed.compilerOptions.paths).some(key => key.includes('*') && !key.endsWith('/*'))) reasons.add('UNSUPPORTED_RESOLUTION');
      aliases = parsePathAliases(parsed, path);
      if (aliases) break;
    } catch { reasons.add('UNSUPPORTED_RESOLUTION'); }
  }
  if (tree.some(file => /(^|\/)tsconfig[^/]*\.json$/.test(file.path)
    && !TSCONFIG_PATHS.includes(file.path) && !ignored(file.path)
    && !file.path.split('/').some(part => ['node_modules', 'dist', 'vendor'].includes(part)))) reasons.add('UNSUPPORTED_RESOLUTION');
  return aliases;
}
