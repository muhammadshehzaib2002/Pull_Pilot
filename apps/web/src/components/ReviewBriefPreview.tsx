"use client";

import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowRight, Check, ChevronRight, Code2, FileCode2, Files, Folder, GitBranch, GitPullRequest, MessageSquare, Search } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import styles from './review-brief.module.css';

const EXAMPLES = [
  {
    id: 'users', name: 'users.ts', path: 'src/api/users.ts', start: 12,
    title: 'Await the query before checking its result',
    explanation: 'findUnique returns a Promise. Without await, the not-found check never runs and an unknown user returns null instead of throwing.',
    note: 'An unknown user should reach the not-found handler.',
    lines: (fixed: boolean) => [
      'export async function getUser(id: string) {',
      `  const user = ${fixed ? 'await ' : ''}db.user.findUnique({ where: { id } });`,
      '  if (!user) {',
      '    throw new NotFoundError("User not found");',
      '  }',
      '  return user;',
      '}',
    ],
  },
  {
    id: 'webhooks', name: 'webhooks.ts', path: 'src/api/webhooks.ts', start: 24,
    title: 'Stop processing after rejecting the request',
    explanation: 'Sending a 401 response does not stop this handler. An invalid request still reaches processWebhook. Return after rejecting the signature.',
    note: 'Rejected webhook requests should not process the payload.',
    lines: (fixed: boolean) => [
      'export async function webhook(req, res) {',
      '  if (!isValidSignature(req)) {',
      `    ${fixed ? 'return ' : ''}res.status(401).end();`,
      '  }',
      '  await processWebhook(req.body);',
      '  return res.status(204).end();',
      '}',
    ],
  },
] as const;

function CodeLine({ text }: { text: string }) {
  return <>{text.split(/("[^"\n]*"|\b(?:export|async|function|const|await|if|throw|new|return|string)\b)/g).map((part, index) => (
    <span key={index} className={part.startsWith('"') ? styles.string : /^(export|async|function|const|await|if|throw|new|return|string)$/.test(part) ? styles.keyword : undefined}>{part}</span>
  ))}</>;
}

/** All interactions use sample data; no review requests or repository changes. */
export function ReviewBriefPreview() {
  const [selectedFile, setSelectedFile] = useState('users');
  const [showFix, setShowFix] = useState(false);
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'files' | 'summary'>('files');
  const tabId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const example = EXAMPLES.find(file => file.id === selectedFile) ?? EXAMPLES[0];
  const filtered = EXAMPLES.filter(file => file.path.toLowerCase().includes(query.toLowerCase()));
  const changedLine = example.id === 'users' ? 1 : 2;

  function openFile(id: string) {
    setSelectedFile(id);
    setShowFix(false);
    setActiveTab('files');
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : event.key === 'ArrowRight' || event.key === 'ArrowLeft' ? 1 - index : null;
    if (next === null) return;
    event.preventDefault();
    setActiveTab(next === 0 ? 'files' : 'summary');
    tabRefs.current[next]?.focus();
  }

  return (
    <figure id="demo" className={styles.brief} aria-label="Example code review">
      <div className={styles.repoBar}>
        <span><GitBranch size={16} aria-hidden="true" /><span>example</span><span className={styles.slash}>/</span><strong>api-service</strong></span>
        <span className={styles.exampleLabel}>Example repository</span>
      </div>
      <div className={styles.reviewHeader}>
        <div className={styles.reviewIdentity}>
          <span className={styles.prIcon}><GitPullRequest size={20} aria-hidden="true" /></span>
          <div><h2>Handle API errors correctly <span>#24</span></h2><div className={styles.branch}><code>feature/api-errors</code><ArrowRight size={12} aria-hidden="true" /><code>main</code></div></div>
        </div>
        <span className={styles.reviewCount}><MessageSquare size={14} aria-hidden="true" /> 2 findings</span>
      </div>
      <div className={styles.tabs} role="tablist" aria-label="Example review views">
        {(['files', 'summary'] as const).map((tab, index) => (
          <button key={tab} type="button" ref={node => { tabRefs.current[index] = node; }} role="tab" id={`${tabId}-${tab}`} aria-controls={`${tabId}-panel`} aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1} onClick={() => setActiveTab(tab)} onKeyDown={event => onTabKeyDown(event, index)}>
            {tab === 'files' ? <Files size={15} aria-hidden="true" /> : <MessageSquare size={15} aria-hidden="true" />}
            {tab === 'files' ? 'Files changed' : 'Review summary'}<span>2</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${activeTab}`} tabIndex={0}>
        {activeTab === 'files' ? (
          <div className={styles.workspace}>
            <aside className={styles.fileSidebar} aria-label="Example changed files">
              <label className={styles.fileSearch}><Search size={14} aria-hidden="true" /><input type="search" aria-label="Filter example files" placeholder="Filter files" name="example-file-filter" autoComplete="off" spellCheck={false} value={query} onChange={event => setQuery(event.target.value)} /></label>
              <div className={styles.folder}><Folder size={14} aria-hidden="true" /> src / api</div>
              <div className={styles.fileList}>
                {filtered.map(file => <button type="button" key={file.id} aria-pressed={file.id === selectedFile} onClick={() => openFile(file.id)}><FileCode2 size={14} aria-hidden="true" />{file.name}<span>1</span></button>)}
                {filtered.length === 0 && <p className={styles.empty}>No matching files.</p>}
              </div>
              <div className={styles.fileHint}><Code2 size={15} aria-hidden="true" /><p>Select a file to inspect its finding.</p></div>
            </aside>
            <div className={styles.reviewArea}>
              <div className={styles.diff}>
                <div className={styles.diffHeader}><FileCode2 size={14} aria-hidden="true" /><span translate="no">{example.path}</span><span className={styles.diffState}>{showFix ? 'Suggestion' : 'Diff'}</span></div>
                <div className={styles.hunk}>@@ -{example.start},7 +{example.start},7 @@</div>
                <div className={styles.code} tabIndex={0} role="region" aria-label="Example code, scroll horizontally to read long lines">
                  {example.lines(showFix).map((line, index) => <div key={index} className={index === changedLine ? (showFix ? styles.fixed : styles.changed) : undefined}><span className={styles.lineNumber} aria-hidden="true">{example.start + index}</span><span className={styles.diffSign} aria-hidden="true">{index === changedLine ? '+' : ' '}</span><code><CodeLine text={line} /></code></div>)}
                </div>
                <div className={styles.codeNote}><GitBranch size={13} aria-hidden="true" /><span>{showFix ? 'Showing the suggested change. Your repository is unchanged.' : example.note}</span></div>
              </div>
              <aside className={styles.findings} aria-label="Example finding">
                <div className={styles.findingsHeading}>Findings <span>1</span></div>
                <div className={styles.finding}>
                  <div className={styles.findingMeta}><span className={styles.bot}><BrandLogo size={24} />Pull Pilot</span><span className={styles.severity}>Medium</span></div>
                  <h3>{example.title}</h3><span className={styles.location}>Line {example.start + changedLine}</span>
                  <p>{example.explanation}</p>
                  <button type="button" className={styles.suggestButton} aria-pressed={showFix} onClick={() => setShowFix(!showFix)}>{showFix ? <Check size={14} aria-hidden="true" /> : <Code2 size={14} aria-hidden="true" />}{showFix ? 'Show original code' : 'Show suggested change'}</button>
                </div>
                <p className={styles.findingNote}>Verify suggested fixes before applying them.</p>
              </aside>
            </div>
          </div>
        ) : (
          <div className={styles.summary}>
            <h3>2 findings across 2 files</h3><p>Sample review notes. Select a finding to inspect the changed code.</p>
            {EXAMPLES.map(file => <button type="button" key={file.id} onClick={() => openFile(file.id)}><FileCode2 size={17} aria-hidden="true" /><span><strong>{file.title}</strong><small>{file.path}</small></span><ChevronRight size={16} aria-hidden="true" /></button>)}
          </div>
        )}
      </div>
      <figcaption className={styles.caption}><span className={styles.captionMark} aria-hidden="true" />Illustrative example · no AI request. All controls use sample data.</figcaption>
    </figure>
  );
}
