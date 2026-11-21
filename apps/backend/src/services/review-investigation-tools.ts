import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import picomatch from 'picomatch';
import type { GitHubService, RepoTreeEntry, RepoTreeResult } from './github.service';
import { SCANNER_SOURCE_EXTENSIONS, CONTEXT_EXCLUDED_SEGMENTS } from '../utils/constants';
import { withContextSignal } from './context-discovery-types';
import type { InvestigationReason, InvestigationToolBudget, InvestigationToolResult } from './ai/investigation-types';
import type { SourceReader } from './ai/definition-lookup';

const MAX_FILE_BYTES = 64 * 1024, MAX_SOURCE_BYTES = 256 * 1024, MAX_DOWNLOADS = 32;
const SEARCH_DOWNLOADS = MAX_DOWNLOADS - 8, SEARCH_BYTES = MAX_SOURCE_BYTES - 64 * 1024;
const MAX_RESULT_BYTES = 8 * 1024;
const extensions = new Set([...SCANNER_SOURCE_EXTENSIONS, '.prisma', '.graphql', '.gql', '.proto', '.json', '.yaml', '.yml', '.md']);
const safePath = (path: string) => path.length > 0 && path.length <= 512 && !/[\\\x00-\x1f\x7f:]/.test(path)
  && !path.startsWith('/') && path.split('/').every(segment => segment && segment !== '.' && segment !== '..');
const sensitive = (segment: string) => /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|credentials(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|ed25519|ecdsa)(?:\..*)?)$/i.test(segment)
  || /\.(?:pem|key|p12|pfx|keystore|cert)$/i.test(segment);
interface RetrievalHints {
  preferredPaths?: string[];
  /** Trusted snapshot metadata only; missing bodies are not fetched elsewhere. */
  knownUnavailablePaths?: string[];
}

/** Every read is a member of this exact-HEAD allowlist. */
export function createReviewInvestigationTools(input: RetrievalHints & {
  github: Pick<GitHubService, 'getTree' | 'getFileContent'>;
  owner: string; repo: string; headSha: string; ignore: string[];
  beforeRead(): Promise<void>;
}) {
  if (!/^[a-f0-9]{40}$/i.test(input.headSha)) throw new Error('Investigation requires an exact commit SHA');
  return createRepositoryInvestigationTools({ snapshot: input.headSha, ignore: input.ignore, beforeRead: input.beforeRead,
    preferredPaths: input.preferredPaths, knownUnavailablePaths: input.knownUnavailablePaths,
    getTree: signal => input.github.getTree(input.owner, input.repo, input.headSha, signal),
    getFileContent: (path, signal) => input.github.getFileContent(input.owner, input.repo, path, input.headSha, signal) });
}

/** Shared fixed budgets for hosted exact-HEAD reads and local snapshots. */
export function createRepositoryInvestigationTools(input: RetrievalHints & {
  snapshot: string; ignore: string[]; beforeRead(): Promise<void>;
  getTree(signal: AbortSignal): Promise<RepoTreeResult | null>;
  getFileContent(path: string, signal: AbortSignal): Promise<string | null>;
}) {
  const ignored = picomatch(input.ignore, { dot: true });
  const preferred = new Set((input.preferredPaths ?? []).slice(0, 100).filter(safePath));
  const directories = new Set([...preferred].map(path => posix.dirname(path)));
  const unavailable = new Set(input.knownUnavailablePaths ?? []);
  let inventory: RepoTreeEntry[] | undefined, inventoryHash = '', treePartial = false, downloads = 0, sourceBytes = 0;
  const bodies = new Map<string, string | null>();
  async function files(signal: AbortSignal) {
    if (inventory) return inventory;
    const tree = await withContextSignal(input.getTree(signal), signal);
    if (!tree) throw new Error('inventory unavailable');
    treePartial = tree.truncated || tree.files.length > 10000;
    const rank = (path: string) => preferred.has(path) ? 0 : directories.has(posix.dirname(path)) ? 1 : 2;
    inventory = tree.files.slice(0, 10000).filter(file => safePath(file.path)
      && ['100644', '100755'].includes(file.mode)
      && Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= MAX_FILE_BYTES
      && !ignored(file.path) && !file.path.split('/').some(segment => sensitive(segment)
        || CONTEXT_EXCLUDED_SEGMENTS.has(segment) || segment.startsWith('.'))
      && extensions.has(file.path.slice(file.path.lastIndexOf('.')).toLowerCase()))
      .sort((a, b) => rank(a.path) - rank(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    inventoryHash = createHash('sha256').update(JSON.stringify(inventory)).digest('hex');
    return inventory;
  }
  async function read(file: RepoTreeEntry, signal: AbortSignal, search = false) {
    if (unavailable.has(file.path)) return null;
    if (bodies.has(file.path)) return bodies.get(file.path)!;
    if (downloads >= (search ? SEARCH_DOWNLOADS : MAX_DOWNLOADS)
      || sourceBytes + file.size > (search ? SEARCH_BYTES : MAX_SOURCE_BYTES)) return undefined;
    downloads++;
    const content = await withContextSignal(input.getFileContent(file.path, signal), signal);
    if (content === null || content.includes('\0') || Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
      bodies.set(file.path, null); return null;
    }
    sourceBytes += Buffer.byteLength(content, 'utf8');
    if (sourceBytes > (search ? SEARCH_BYTES : MAX_SOURCE_BYTES)) { bodies.set(file.path, null); return undefined; }
    bodies.set(file.path, content); return content;
  }
  return async (name: string, raw: unknown, signal: AbortSignal, budget?: InvestigationToolBudget): Promise<InvestigationToolResult> => {
    signal.throwIfAborted();
    await input.beforeRead();
    signal.throwIfAborted();
    const limit = Math.min(MAX_RESULT_BYTES, budget?.maxOutputBytes ?? MAX_RESULT_BYTES);
    if (!Number.isSafeInteger(limit) || limit < 512) return { content: '', partial: true, reason: 'OUTPUT_LIMIT' };
    const reasons = new Set<InvestigationReason>();
    function result(data: unknown): InvestigationToolResult {
      const codes = [...reasons];
      const content = JSON.stringify({ snapshot: input.snapshot, data, partial: Boolean(codes.length), ...(codes.length ? { reason: codes[0], reasons: codes } : {}) });
      if (Buffer.byteLength(content) > limit) return { content: '{"partial":true,"reason":"OUTPUT_LIMIT","data":{"message":"Not enough output space for this page. Finish from supplied evidence."}}', partial: true, reason: 'OUTPUT_LIMIT' };
      return { content, ...(codes.length ? { partial: true, reason: codes[0], reasons: codes } : {}) };
    }
    const bounded = (lines: unknown[], next: unknown) => Buffer.byteLength(JSON.stringify([...lines, next]), 'utf8') <= limit - Math.min(1024, Math.floor(limit / 2));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { content: 'Invalid tool arguments', isError: true, partial: true, reason: 'TOOL_UNAVAILABLE' };
    const args = raw as Record<string, unknown>;
    try {
      if (!['find_files', 'search_code', 'read_file'].includes(name)) throw new Error();
      const io = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      const entries = await files(io);
      if (treePartial) reasons.add('TREE_PARTIAL');
      // Cursors carry only offsets, bound to the snapshot, filtered inventory
      // and query. They never authorize a new path, repository or permission.
      const scope = JSON.stringify([input.snapshot, inventoryHash, name, args.query, args.pathPrefix ?? null]);
      const encode = (index: number, line = 0) => {
        const value = Buffer.from(JSON.stringify([index, line])).toString('base64url');
        return value + '.' + createHash('sha256').update(scope + value).digest('hex').slice(0, 32);
      };
      const decode = (length: number): [number, number] => {
        if (args.cursor === undefined) return [0, 0];
        if (typeof args.cursor !== 'string' || args.cursor.length > 512) throw new Error();
        const [value, digest, extra] = args.cursor.split('.');
        if (!value || extra !== undefined || digest !== createHash('sha256').update(scope + value).digest('hex').slice(0, 32)) throw new Error();
        const offset: unknown = JSON.parse(Buffer.from(value, 'base64url').toString());
        if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isSafeInteger)
          || offset[0] < 0 || offset[0] > length || offset[1] < 0 || offset[1] > MAX_FILE_BYTES + 1) throw new Error();
        return offset as [number, number];
      };
      if (name === 'find_files') {
        if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 160) throw new Error();
        const matches = entries.filter(file => file.path.toLowerCase().includes((args.query as string).toLowerCase()));
        const [start, line] = decode(matches.length); if (line !== 0) throw new Error();
        const paths: string[] = []; let index = start;
        for (; index < matches.length; index++) {
          const page = [...paths, matches[index].path];
          if (paths.length >= 30 || !bounded([], { paths: page, unavailablePaths: page.filter(path => unavailable.has(path)) })) { reasons.add('OUTPUT_LIMIT'); break; }
          paths.push(matches[index].path);
        }
        const unavailablePaths = paths.filter(path => unavailable.has(path));
        if (unavailablePaths.length) reasons.add('SEARCH_PARTIAL');
        return result({ paths, unavailablePaths, nextCursor: index < matches.length ? encode(index) : null });
      }
      if (name === 'read_file') {
        if (typeof args.path !== 'string' || !safePath(args.path)) throw new Error();
        const file = entries.find(file => file.path === args.path);
        if (!file) throw new Error();
        const start = args.startLine ?? 1, end = args.endLine ?? (Number(start) + 79);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || Number(start) < 1 || Number(end) < Number(start) || Number(end) - Number(start) >= 160) throw new Error();
        const content = await read(file, io);
        if (content === undefined) { reasons.add('SOURCE_LIMIT'); return result({ path: file.path, lines: [] }); }
        if (content === null) { reasons.add('SEARCH_PARTIAL'); return result({ path: file.path, lines: [], unavailable: true }); }
        const source = content.split(/\r?\n/), lines: Array<{ line: number; text: string }> = [];
        let index = Number(start) - 1, omittedLine: number | undefined;
        for (; index < Math.min(Number(end), source.length); index++) {
          const line = { line: index + 1, text: source[index] };
          if (!bounded(lines, line)) {
            reasons.add('OUTPUT_LIMIT');
            // Disclose a line that cannot fit this page; never fabricate a
            // fragment or return the same unproductive continuation forever.
            if (!lines.length) { omittedLine = index + 1; index++; }
            break;
          }
          lines.push(line);
        }
        return result({ path: file.path, totalLines: source.length, lines,
          nextStartLine: index < Math.min(Number(end), source.length) ? index + 1 : null, ...(omittedLine ? { omittedLine } : {}) });
      }
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 160) throw new Error();
      if (args.pathPrefix !== undefined && (typeof args.pathPrefix !== 'string' || !safePath(args.pathPrefix))) throw new Error();
      const selected = entries.filter(file => !args.pathPrefix || file.path === args.pathPrefix || file.path.startsWith(args.pathPrefix + '/'));
      const [start, startLine] = decode(selected.length);
      const matches: Array<{ path: string; line: number; text: string }> = [];
      let searched = 0, unavailableFiles = 0, nextCursor: string | null = null;
      outer: for (let index = start; index < selected.length; index++) {
        signal.throwIfAborted();
        const file = selected[index], content = await read(file, io, true);
        if (content === undefined) { reasons.add('SOURCE_LIMIT'); nextCursor = encode(index, index === start ? startLine : 0); break; }
        if (content === null) { reasons.add('SEARCH_PARTIAL'); unavailableFiles++; continue; }
        searched++;
        const lines = content.split(/\r?\n/);
        for (let i = index === start ? startLine : 0; i < lines.length; i++) if (lines[i].includes(args.query)) {
          const match = { path: file.path, line: i + 1, text: lines[i].slice(0, 512) };
          if (lines[i].length > 512) reasons.add('OUTPUT_LIMIT');
          if (matches.length >= 30 || !bounded(matches, match)) { reasons.add('OUTPUT_LIMIT'); nextCursor = encode(index, i); break outer; }
          matches.push(match);
        }
      }
      return result({ matches, searchedFiles: searched, eligibleFiles: selected.length, unavailableFiles, literal: true, nextCursor });
    } catch {
      signal.throwIfAborted();
      return { content: 'Tool unavailable: invalid arguments, excluded/missing file, or retrieval failed. Absence is not proof that code does not exist.', isError: true, partial: true, reason: 'TOOL_UNAVAILABLE' };
    }
  };
}

/**
 * Read-only source for definition lookup, with the same path filters and download limits as investigation
 * reads: no secret-looking, ignored, hidden or oversized files. The tree is listed once, on first use.
 */
export function repositorySourceReader(input: RetrievalHints & {
  ignore: string[]; beforeRead(): Promise<void>; signal?: AbortSignal;
  getTree(signal: AbortSignal): Promise<RepoTreeResult | null>;
  getFileContent(path: string, signal: AbortSignal): Promise<string | null>;
}): () => Promise<SourceReader | null> {
  const ignored = picomatch(input.ignore, { dot: true });
  const unavailable = new Set(input.knownUnavailablePaths ?? []);
  let reader: Promise<SourceReader | null> | undefined;
  const io = () => input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
  return () => reader ??= (async () => {
    await input.beforeRead();
    const signal = io();
    const tree = await withContextSignal(input.getTree(signal), signal).catch(() => null);
    if (!tree) return null;
    const allowed = new Map(tree.files.slice(0, 10000).filter(file => safePath(file.path)
      && ['100644', '100755'].includes(file.mode) && Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= MAX_FILE_BYTES
      && !ignored(file.path) && !unavailable.has(file.path) && !file.path.split('/').some(segment => sensitive(segment)
        || CONTEXT_EXCLUDED_SEGMENTS.has(segment) || segment.startsWith('.'))
      && extensions.has(file.path.slice(file.path.lastIndexOf('.')).toLowerCase())).map(file => [file.path, file]));
    let downloads = 0, sourceBytes = 0;
    return {
      paths: [...allowed.keys()],
      preferredPaths: (input.preferredPaths ?? []).filter(path => allowed.has(path)),
      read: async (path: string) => {
        const file = allowed.get(path);
        if (!file || downloads >= MAX_DOWNLOADS || sourceBytes + file.size > MAX_SOURCE_BYTES) return null;
        await input.beforeRead();
        downloads++;
        const readSignal = io();
        const content = await withContextSignal(input.getFileContent(path, readSignal), readSignal);
        if (content === null || content.includes('\0') || Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) return null;
        sourceBytes += Buffer.byteLength(content, 'utf8');
        return content;
      },
    };
  })();
}
