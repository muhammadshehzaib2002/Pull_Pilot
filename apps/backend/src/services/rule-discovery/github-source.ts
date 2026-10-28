import type { GitHubService } from '../github.service';
import { discoverRules, isFixCommit, selectDiscoveryPaths, HOSTED_DISCOVERY_LIMITS, type DiscoveryLimits } from './index';
import type { DiscoveryCommit, DiscoveryFile, DiscoveryResult } from './types';

type GitHubReader = Pick<GitHubService, 'getTree' | 'getBlob' | 'listCommitMessages' | 'getCommitFiles'>;
/** Reuses the encrypted blob cache when the caller supplies one; content is never stored in plaintext. */
type BlobCache = { get(repositoryId: string, blobSha: string): Promise<string | null>; put(repositoryId: string, blobSha: string, path: string, content: string): Promise<void> };

const MAX_FIX_COMMIT_FILE_LOOKUPS = 20;
const CONCURRENCY = 6;

async function mapLimited<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) { const index = next++; out[index] = await run(items[index]); }
  }));
  return out;
}

/** Discovers conventions at one commit. Every read is best-effort: a failure only makes the result incomplete. */
export async function discoverRepositoryRules(input: { github: GitHubReader; owner: string; repo: string; sha: string;
  repositoryId?: string; cache?: BlobCache; signal?: AbortSignal; limits?: DiscoveryLimits }): Promise<DiscoveryResult> {
  const limits = input.limits ?? HOSTED_DISCOVERY_LIMITS;
  const { github, owner, repo, sha, signal } = input;
  let incomplete = false;
  const tree = await github.getTree(owner, repo, sha, signal).catch(() => null);
  if (!tree) incomplete = true;
  const entries = new Map((tree?.files ?? []).filter(file => file.mode !== '120000' && file.mode !== '160000').map(file => [file.path, file]));
  const selected = selectDiscoveryPaths([...entries.keys()], limits);
  incomplete ||= selected.incomplete || tree?.truncated === true;
  const files = (await mapLimited([...selected.instructions, ...selected.sources], async (path): Promise<DiscoveryFile | null> => {
    signal?.throwIfAborted();
    const entry = entries.get(path)!;
    if (entry.size > limits.maxFileBytes) return null;
    try {
      const cached = input.cache && input.repositoryId ? await input.cache.get(input.repositoryId, entry.blobSha) : null;
      const content = cached ?? await github.getBlob(owner, repo, entry.blobSha, signal, limits.maxFileBytes);
      if (content === null) { incomplete = true; return null; }
      if (!cached && input.cache && input.repositoryId) await input.cache.put(input.repositoryId, entry.blobSha, path, content).catch(() => undefined);
      return { path, content };
    } catch { incomplete = true; return null; }
  })).filter((file): file is DiscoveryFile => file !== null);
  let commits: DiscoveryCommit[] = [];
  try {
    commits = await github.listCommitMessages(owner, repo, sha, limits.maxCommits, signal);
    const fixes = commits.filter(isFixCommit).slice(0, MAX_FIX_COMMIT_FILE_LOOKUPS);
    await mapLimited(fixes, async commit => { commit.files = await github.getCommitFiles(owner, repo, commit.sha, signal).catch(() => []); });
  } catch { incomplete = true; }
  signal?.throwIfAborted();
  return discoverRules({ files, commits, incomplete });
}
