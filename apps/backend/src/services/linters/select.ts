import type { LinterTool } from './types';
import { TOOL_CONFIG_FILES } from './registry';

/** Hard caps on what any linter run receives. */
export const LINTER_LIMITS = Object.freeze({
  maxFiles: 60,
  maxFileBytes: 200_000,
  maxTotalBytes: 4_000_000,
});

/**
 * Repository paths become argv entries for a few tools ({files}), so only a
 * conservative character set is accepted. Combined with the "./" prefix the
 * executor adds, no file name can ever be read as an option.
 */
const SAFE_PATH = /^[A-Za-z0-9._@+\- ]+(\/[A-Za-z0-9._@+\- ]+)*$/;
const EXCLUDED_SEGMENTS = new Set(['node_modules', 'vendor', 'dist', 'build', '.git', '__pycache__', '.venv', 'venv', 'bower_components', 'target']);

export function isSafeLinterPath(path: string): boolean {
  if (!SAFE_PATH.test(path) || path.length > 400) return false;
  const segments = path.split('/');
  return !segments.some(segment => segment === '.' || segment === '..' || segment.trim() !== segment || EXCLUDED_SEGMENTS.has(segment));
}

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const extension = (path: string) => {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
};

export function isToolConfigFile(path: string, tool?: LinterTool): boolean {
  const name = basename(path);
  return TOOL_CONFIG_FILES.some(pattern => pattern.test(name)) || (tool?.ignoreFiles ?? []).some(pattern => pattern.test(name));
}

/** Path-only applicability (no content test); used to decide which changed files to fetch. */
export function pathMatchesTool(tool: LinterTool, path: string): boolean {
  if (isToolConfigFile(path, tool)) return false;
  const { match } = tool;
  const base = basename(path);
  const hit = match.anyText ||
    (match.extensions?.includes(extension(path)) ?? false) ||
    (match.basenames?.includes(base) ?? false) ||
    (match.paths?.some(pattern => pattern.test(path)) ?? false);
  if (!hit) return false;
  return !match.within || match.within.some(pattern => pattern.test(path));
}

export function fileMatchesTool(tool: LinterTool, path: string, content: string): boolean {
  if (!pathMatchesTool(tool, path)) return false;
  return !tool.match.content || tool.match.content.test(content);
}

const looksBinary = (content: string) => content.includes('\u0000') || /[\x01-\x08\x0e-\x1a]/.test(content.slice(0, 8000));

/** Safe, bounded subset of the changed files; everything dropped is counted. */
export function prepareLinterFiles(files: Map<string, string>): { files: Map<string, string>; skipped: number } {
  const kept = new Map<string, string>();
  let skipped = 0, total = 0;
  for (const [rawPath, content] of files) {
    const path = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
    const bytes = Buffer.byteLength(content, 'utf8');
    if (!isSafeLinterPath(path) || !content || bytes > LINTER_LIMITS.maxFileBytes || looksBinary(content) ||
        kept.size >= LINTER_LIMITS.maxFiles || total + bytes > LINTER_LIMITS.maxTotalBytes) {
      skipped += 1;
      continue;
    }
    total += bytes;
    kept.set(path, content);
  }
  return { files: kept, skipped };
}

export interface ToolSelection {
  tool: LinterTool;
  files: Array<[string, string]>;
}

/** Tools whose file types appear in the change, each with exactly its own files. */
export function selectTools(tools: LinterTool[], files: Map<string, string>): ToolSelection[] {
  const out: ToolSelection[] = [];
  for (const tool of tools) {
    const selected = [...files].filter(([path, content]) => fileMatchesTool(tool, path, content));
    if (selected.length) out.push({ tool, files: selected });
  }
  return out;
}

/** True when some tool could apply to this path (fetch decision before contents exist). */
export function isLinterCandidatePath(tools: LinterTool[], path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  return isSafeLinterPath(normalized) && tools.some(tool => pathMatchesTool(tool, normalized));
}
