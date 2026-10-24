'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { GitBranch, Plus, Trash2, Play, ArrowUpRight, History, ShieldCheck, Terminal, ChevronRight, KeyRound, GitPullRequest, Check, LoaderCircle } from 'lucide-react';
import { Sidebar } from '../../components/Sidebar';
import { Pagination } from '../../components/Pagination';
import { useAuth } from '../../lib/useAuth';
import { api, type PaginationMeta } from '../../lib/api';
import { GITHUB_APP_INSTALL_URL } from '../../utils/constants';
import styles from './repositories.module.css';

export const ROUTES = {
  HISTORY: '/history',
  REPOSITORIES: '/repositories',
  DASHBOARD: '/dashboard',
  VAULT: '/vault',
} as const;

interface Repository {
  id: string;
  githubRepoId: string;
  fullName: string;
  webhookId: string | null;
  isActive: boolean;
  createdAt: string;
  installation?: { id: string } | null;
}

export default function RepositoriesPage() {
  const { user, loading: authLoading, error: authError, retry: retryAuth } = useAuth();
  const [repos, setRepos] = useState<Repository[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [activeCount, setActiveCount] = useState(0);
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [triggerOpen, setTriggerOpen] = useState<string | null>(null);
  const [prNumber, setPrNumber] = useState('');
  const [auditMode, setAuditMode] = useState<'branch' | 'pr'>('branch');
  const [branchName, setBranchName] = useState('main');

  const refresh = useCallback((targetPage: number) => {
    return api<{
        repositories: Repository[];
        pagination: PaginationMeta;
        activeCount: number;
      }>(`/api/repositories?page=${targetPage}&limit=50`).then(res => {
      setRepos(res.repositories);
      setLoadError('');
      setPagination(res.pagination);
      setActiveCount(res.activeCount);
      // Disconnecting the last row of the last page leaves an empty page —
      // step back to the final page that still has content.
      if (res.repositories.length === 0 && res.pagination.page > res.pagination.totalPages) {
        setPage(res.pagination.totalPages);
      }
    }).catch(() => {
      setLoadError('Repositories could not be loaded. Please retry.');
    }).finally(() => {
      setLoadingRepos(false);
    });
  }, []);

  useEffect(() => {
    if (user) void refresh(page);
  }, [user, page, refresh]);

  function goToPage(next: number) {
    setLoadingRepos(true);
    setPage(next);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.includes('/')) {
      setMessage({ kind: 'err', text: 'Use the form "owner/repo".' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await api<{ warning?: string }>('/api/repositories', {
        method: 'POST',
        body: JSON.stringify({ fullName: fullName.trim() }),
      });
      setFullName('');
      setMessage({
        kind: 'ok',
        text: res.warning
          ? `Repo connected. ${res.warning}`
          : 'Repo connected. Webhook installed on GitHub.',
      });
      // A freshly connected repo sorts to the top of page 1, so make sure the
      // user is looking at the page where it actually appeared.
      if (page === 1) {
        await refresh(1);
      } else {
        setLoadingRepos(true);
        setPage(1);
      }
    } catch (err) {
      setMessage({ kind: 'err', text: (err as { error?: string }).error || 'Failed to connect.' });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(id: string, name: string) {
    if (!confirm(`Disconnect ${name}? The webhook will be removed from GitHub.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      await api(`/api/repositories/${id}`, { method: 'DELETE' });
      setMessage({ kind: 'ok', text: `Disconnected ${name}.` });
      await refresh(page);
    } catch (err) {
      setMessage({ kind: 'err', text: (err as { error?: string }).error || 'Failed to disconnect.' });
    } finally {
      setBusy(false);
    }
  }

  async function triggerAudit(repoId: string) {
    setBusy(true);
    setMessage(null);
    try {
      let body: { pullNumber?: number; branch?: string } = {};
      if (auditMode === 'pr') {
        if (!prNumber.trim() || !Number.isSafeInteger(Number(prNumber)) || Number(prNumber) < 1) {
          setMessage({ kind: 'err', text: 'Please enter a valid Pull Request number.' });
          setBusy(false);
          return;
        }
        body = { pullNumber: Number(prNumber) };
      } else {
        body = { branch: branchName.trim() || undefined };
      }

      const res = await api<{ jobId: string }>(`/api/repositories/${repoId}/analyze`, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      const label = auditMode === 'branch' 
        ? `branch '${branchName.trim() || 'default'}'` 
        : `PR #${prNumber}`;
      setMessage({
        kind: 'ok',
        text: `Queued audit for ${label} (Job ${res.jobId.slice(0, 8)}). Check Dashboard or History to see the live results!`,
      });
      setTriggerOpen(null);
      setPrNumber('');
    } catch (err) {
      setMessage({ kind: 'err', text: (err as { error?: string }).error || 'Failed to queue audit.' });
    } finally {
      setBusy(false);
    }
  }

  const waiting = authLoading || !user;

  return (
    <div className={`dashboard-grid ${styles.page}`}>
      <Sidebar user={user ?? null} theme="dark" />
      <main className={styles.main}>
        <div className={styles.breadcrumb}>
          <span>Workspace</span><ChevronRight size={12} aria-hidden="true" /><span>Repositories</span>
          <Link href="/local-review" className={styles.topLink}>Review locally <ArrowUpRight size={13} aria-hidden="true" /></Link>
        </div>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}><span className={styles.dot} /> YOUR CODE, CONNECTED</span>
            <h1>Repositories<span className={styles.titleDot}>.</span></h1>
            <p>Bring your repositories together. Catch issues before they become part of your codebase.</p>
          </div>
          <Link href={ROUTES.HISTORY} className={styles.secondaryButton}><History size={15} aria-hidden="true" /> Review history</Link>
        </header>

        {authError && !user ? (
          <div role="alert" className={styles.error}>
            <p>{authError}</p>
            <button type="button" className={styles.secondaryButton} onClick={retryAuth}>Retry session check</button>
          </div>
        ) : (
          <>
            {message && <div role={message.kind === 'ok' ? 'status' : 'alert'} className={message.kind === 'ok' ? styles.notice : styles.error}>{message.kind === 'ok' && <Check size={16} aria-hidden="true" />}{message.text}</div>}
            <div className={styles.contentGrid}>
              <section className={styles.repositories} aria-labelledby="repositories-heading">
                <div className={styles.sectionHeading}>
                  <div><h2 id="repositories-heading">Your repositories</h2><p>Manage connections, review rules, and findings.</p></div>
                  <span className={styles.count}>{waiting || loadingRepos ? 'Loading…' : loadError ? 'Connection count unavailable' : `Connected (${activeCount})`}</span>
                </div>
                {loadError && !waiting ? (
                  <div role="alert" className={styles.error}><p>{loadError}</p><button type="button" className={styles.secondaryButton} onClick={() => { setLoadingRepos(true); void refresh(page); }}>Retry repositories</button></div>
                ) : waiting || loadingRepos ? (
                  <div className={styles.repoList} aria-label="Loading repositories" aria-busy="true"><RepositorySkeleton /><RepositorySkeleton /></div>
                ) : repos.length === 0 ? (
                  <div className={styles.empty}>
                    <div className={styles.emptyIcon}><GitBranch size={25} aria-hidden="true" /></div>
                    <h3>No repositories connected yet.</h3>
                    <p>Your next code review starts here. Connect a repository and give every change a second look.</p>
                    <a href="#connect-repository" className={styles.primaryButton}><Plus size={15} aria-hidden="true" /> Connect your first repository</a>
                  </div>
                ) : (
                  <div className={styles.repoList}>
                    {repos.map(r => {
                      const automatic = Boolean(r.webhookId || r.installation);
                      return (
                        <article key={r.id} className={styles.repoCard}>
                          <div className={styles.repoTop}>
                            <div className={styles.repoIdentity}>
                              <div className={styles.repoIcon}><GitBranch size={19} aria-hidden="true" /></div>
                              <div className={styles.repoName}>
                                <h3><a href={`https://github.com/${r.fullName}`} target="_blank" rel="noopener noreferrer" title="View on GitHub">{r.fullName}<ArrowUpRight size={13} aria-hidden="true" /></a></h3>
                                <p>Added {new Date(r.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                              </div>
                            </div>
                            <span className={r.isActive ? styles.status : styles.inactive}><span className={styles.dot} />{r.isActive ? 'Connected' : 'Disconnected'}</span>
                          </div>
                          <div className={styles.repoDetails}>
                            <span><GitPullRequest size={13} aria-hidden="true" />{r.isActive ? automatic ? 'Automatic PR & push reviews' : 'Manual reviews' : 'Reconnect to resume reviews'}</span>
                            {r.isActive && <span><ShieldCheck size={13} aria-hidden="true" /> Repository rules</span>}
                          </div>
                          <div className={styles.repoActions}>
                            {r.isActive ? (
                              <>
                                <Link href={`/rules?repo=${r.id}`} className={styles.actionButton} title="Engineering Rules"><ShieldCheck size={14} aria-hidden="true" /> Rules</Link>
                                <Link href={ROUTES.HISTORY} className={styles.actionButton} title="View Review Findings"><History size={14} aria-hidden="true" /> Findings</Link>
                                <button type="button" onClick={() => setTriggerOpen(triggerOpen === r.id ? null : r.id)} className={styles.runButton} disabled={busy} aria-expanded={triggerOpen === r.id} aria-controls={`audit-${r.id}`}><Play size={13} aria-hidden="true" /> Run review</button>
                                <button type="button" onClick={() => disconnect(r.id, r.fullName)} disabled={busy} className={styles.removeButton} aria-label={`Disconnect ${r.fullName}`} title="Disconnect repository"><Trash2 size={14} aria-hidden="true" /></button>
                              </>
                            ) : (
                              <button type="button" className={styles.actionButton} onClick={() => { setFullName(r.fullName); document.getElementById('repository-name')?.focus(); }}>Reconnect repository <ArrowUpRight size={13} aria-hidden="true" /></button>
                            )}
                          </div>
                          {triggerOpen === r.id && r.isActive && (
                            <div id={`audit-${r.id}`} className={styles.auditPanel}>
                              <div className={styles.auditHeading}>
                                <h4>Choose what to review</h4>
                                <div className={styles.tabs} role="group" aria-label="Review target">
                                  <button type="button" onClick={() => setAuditMode('branch')} aria-pressed={auditMode === 'branch'}>Branch</button>
                                  <button type="button" onClick={() => setAuditMode('pr')} aria-pressed={auditMode === 'pr'}>Pull request</button>
                                </div>
                              </div>
                              <label className={styles.fieldLabel} htmlFor={`target-${r.id}`}>{auditMode === 'branch' ? 'Branch name' : 'Pull request number'}</label>
                              <div className={styles.auditInputRow}>
                                <input id={`target-${r.id}`} type={auditMode === 'branch' ? 'text' : 'number'} min={auditMode === 'pr' ? 1 : undefined} value={auditMode === 'branch' ? branchName : prNumber} onChange={e => auditMode === 'branch' ? setBranchName(e.target.value) : setPrNumber(e.target.value)} placeholder={auditMode === 'branch' ? 'e.g. main or master' : 'e.g. 42'} className={styles.input} />
                                <button type="button" onClick={() => triggerAudit(r.id)} disabled={busy} className={styles.primaryButton}>{busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}{auditMode === 'branch' ? 'Audit Branch' : 'Queue PR Audit'}</button>
                              </div>
                              <p className={styles.help}>{auditMode === 'branch' ? 'Reviews the latest commit diff on this branch.' : 'Reviews the changes in this GitHub pull request.'}</p>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
                {!waiting && !loadError && <Pagination page={page} totalPages={pagination?.totalPages ?? 1} total={pagination?.total} noun="repositories" busy={loadingRepos} onChange={goToPage} />}
                <section className={styles.localReview} aria-labelledby="local-review-heading">
                  <div className={styles.localCopy}>
                    <span className={styles.eyebrow}><Terminal size={13} aria-hidden="true" /> BEFORE YOU PUSH</span>
                    <h2 id="local-review-heading">Great reviews start locally.</h2>
                    <p>Use Pull Pilot with Claude Code or Codex, right where you write code. Delegated review uses your agent’s model.</p>
                    <Link href="/local-review" className={styles.localLink}>Set up local review <ArrowUpRight size={15} aria-hidden="true" /></Link>
                  </div>
                  <div className={styles.terminal} aria-label="Local review example">
                    <div className={styles.terminalBar}><span /><span /><span /><small>your terminal</small></div>
                    <code><span>$</span> pullpilot delegate preview</code>
                    <p>Start with your local Git changes.</p>
                    <span className={styles.agentTags}>Claude Code <span>+</span> Codex</span>
                  </div>
                </section>
              </section>
              <aside className={styles.connectColumn} aria-label="Repository setup">
                <form id="connect-repository" onSubmit={add} className={styles.connectCard}>
                  <span className={styles.panelIcon}><Plus size={20} aria-hidden="true" /></span>
                  <h2>Connect a repository</h2>
                  <p>Add your GitHub repository to start reviewing pull requests and pushes.</p>
                  <label className={styles.fieldLabel} htmlFor="repository-name">Repository</label>
                  <input id="repository-name" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="owner/repository" className={styles.input} autoCapitalize="none" autoCorrect="off" spellCheck={false} required disabled={busy || waiting} aria-describedby="repository-help" />
                  <p id="repository-help" className={styles.help}>For example, vercel/next.js</p>
                  <button type="submit" disabled={busy || waiting} className={styles.primaryButton}>{busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}{busy ? 'Connecting…' : 'Connect repository'}</button>
                  <div className={styles.divider}><span>or use the GitHub App</span></div>
                  <a href={GITHUB_APP_INSTALL_URL} className={styles.secondaryButton}><GitBranch size={15} aria-hidden="true" /> Install GitHub App <ArrowUpRight size={13} aria-hidden="true" /></a>
                  <div className={styles.providerNote}><KeyRound size={15} aria-hidden="true" /><p>Choose your review provider in the <Link href={ROUTES.VAULT}>API Key Vault</Link>.</p></div>
                </form>
                <div className={styles.stepsCard}>
                  <span className={styles.eyebrow}>FROM CODE TO CONFIDENCE</span>
                  <ol>
                    <li><span>01</span><div><h3>Connect your code</h3><p>Add a repository or install the GitHub App.</p></div></li>
                    <li><span>02</span><div><h3>Make the rules yours</h3><p>Set review guidelines for your team.</p></div></li>
                    <li><span>03</span><div><h3>Review every change</h3><p>Get feedback on pull requests and pushes.</p></div></li>
                  </ol>
                </div>
              </aside>
            </div>
          </>
        )}
        <footer className={styles.footer}><span>Pull Pilot <span>/</span> A second look at every change.</span><Link href="/support">Need a hand? <ArrowUpRight size={12} aria-hidden="true" /></Link></footer>
      </main>
    </div>
  );
}

function RepositorySkeleton() {
  return (
    <div className={styles.repoCard} aria-hidden="true">
      <div className={styles.repoIdentity}>
        <div className="skeleton" style={{ width: 40, height: 40, borderRadius: 10 }} />
        <div className={styles.skeletonLines}><div className="skeleton" style={{ width: '75%', height: 16 }} /><div className="skeleton" style={{ width: '45%', height: 12 }} /></div>
      </div>
      <div className="skeleton" style={{ width: '85%', height: 12, margin: '24px 0' }} />
      <div className="skeleton" style={{ width: 200, height: 32 }} />
    </div>
  );
}
