'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy } from 'lucide-react';
import { GITHUB_REPO_URL } from '../config/brand';
import styles from './landing.module.css';

const COMMANDS = [
  { key: 'clone', label: 'Self-host', cmd: `git clone ${GITHUB_REPO_URL}.git` },
  { key: 'services', label: 'Postgres + Redis', cmd: 'docker compose up -d postgres redis' },
  { key: 'rules', label: 'Repo rules', cmd: `printf 'min_severity: medium\\n' > .aipr.yml` },
];

const GREEN = '#2bde5e';
const DIM = 'rgba(255,255,255,0.4)';
const TEXT = 'rgba(255,255,255,0.85)';
const TAG = '#7dd3fc';
const VALUE = '#fcd34d';

/** Fictional log in the shape of a real review: queue, diff, context, provider, comments. */
const LOG: { tone: 'cmd' | 'run' | 'ok' | 'rule' | 'text' | 'blank'; text: string; value?: string }[] = [
  { tone: 'cmd', text: 'git push origin feature/auth-tokens' },
  { tone: 'run', text: 'Review queued for PR', value: '#42' },
  { tone: 'ok', text: 'Fetched diff ·', value: '3 files changed' },
  { tone: 'run', text: 'Building context: imports, callers, tests' },
  { tone: 'ok', text: 'Rules loaded from', value: '.aipr.yml' },
  { tone: 'run', text: 'Sending to your configured provider' },
  { tone: 'ok', text: 'Posted', value: '2 inline comments' },
  { tone: 'blank', text: '' },
  { tone: 'rule', text: '─── src/auth/token.ts:23-26 ───' },
  { tone: 'text', text: 'Use a constant-time comparison for HMAC tokens.' },
];

function LogLine({ line }: { line: typeof LOG[number] }) {
  if (line.tone === 'blank') return <span>&nbsp;</span>;
  if (line.tone === 'cmd') return <span><span style={{ color: GREEN }}>$ </span><span style={{ color: TEXT }}>{line.text}</span></span>;
  if (line.tone === 'rule') return <span style={{ color: DIM }}>{line.text}</span>;
  if (line.tone === 'text') return <span style={{ color: TEXT }}>{line.text}</span>;
  return (
    <span>
      <span style={{ color: TAG }}>[pullpilot]</span>
      <span style={{ color: line.tone === 'ok' ? GREEN : '#60a5fa' }}>{line.tone === 'ok' ? ' ✔ ' : ' ▶ '}</span>
      <span style={{ color: TEXT }}>{line.text}</span>
      {line.value && <span style={{ color: VALUE }}> {line.value}</span>}
    </span>
  );
}

export function LandingHero() {
  const [active, setActive] = useState(COMMANDS[0].key);
  const [toast, setToast] = useState<string | null>(null);
  const command = COMMANDS.find(c => c.key === active) ?? COMMANDS[0];

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 1200);
    return () => clearTimeout(timer);
  }, [toast]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast('Copied!');
    } catch {
      setToast('Copy failed');
    }
  };

  return (
    <section className={styles.hero}>
      <div className={styles.heroGlow} />
      <div className={styles.heroBands} aria-hidden="true" />
      <div className={styles.heroFade} />

      <div className={styles.heroInner}>
        <div className={styles.heroCopy}>
          <div>
            <h1 className={styles.heroTitle}>
              AI pull request reviews<br />with the provider you choose
            </h1>
            <p className={styles.heroText}>
              Connect a GitHub repository, configure your provider, and receive review comments and a history of findings. Verify suggestions before applying them.
            </p>
            <p className={styles.heroNote}>
              Cloud providers require your own API key. Ollama requires a server and model configured by your deployment operator.
            </p>
          </div>

          <div style={{ width: '100%', maxWidth: 520 }}>
            <div className={styles.tabs} role="tablist" aria-label="Setup commands">
              {COMMANDS.map(c => (
                <button
                  key={c.key}
                  type="button"
                  role="tab"
                  aria-selected={c.key === active}
                  onClick={() => setActive(c.key)}
                  className={`${styles.tab} ${c.key === active ? styles.tabActive : ''}`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className={styles.commandBox}>
              <span className={styles.commandText}>{command.cmd}</span>
              <button type="button" className={styles.copyBtn} onClick={() => copy(command.cmd)} aria-label="Copy command">
                <Copy size={16} />
              </button>
            </div>
          </div>

          <div className={styles.heroButtons}>
            <Link className={styles.btnPrimary} href="/dashboard">Open dashboard</Link>
            <a className={styles.btnGhost} href="#use-cases">See setup steps</a>
          </div>
        </div>

        <div className={styles.terminal}>
          <div className={styles.terminalBar}>
            <span>Terminal</span>
            <span style={{ color: DIM }}>Example output</span>
          </div>
          <div className={styles.terminalBody}>
            {LOG.map((line, i) => (
              <div key={i} className={styles.terminalRow}>
                <span className={styles.terminalNum}>{i + 1}</span>
                <LogLine line={line} />
              </div>
            ))}
            <div className={styles.terminalRow}>
              <span className={styles.terminalNum}>{LOG.length + 1}</span>
              <span className={styles.cursor} style={{ color: TEXT }}>▍</span>
            </div>
          </div>
        </div>
      </div>

      {toast && <div className={styles.toast} role="status">{toast}</div>}
    </section>
  );
}
