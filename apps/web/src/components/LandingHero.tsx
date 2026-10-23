'use client';

import Link from 'next/link';
import styles from './landing.module.css';

const GREEN = '#2bde5e';
const DIM = 'rgba(255,255,255,0.4)';
const TEXT = 'rgba(255,255,255,0.85)';
const TAG = '#a78bfa';
const RUN = '#f472b6';
const VALUE = '#7ab4ff';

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
      <span style={{ color: line.tone === 'ok' ? GREEN : RUN }}>{line.tone === 'ok' ? ' ✔ ' : ' ▶ '}</span>
      <span style={{ color: TEXT }}>{line.text}</span>
      {line.value && <span style={{ color: VALUE }}> {line.value}</span>}
    </span>
  );
}

export function LandingHero() {
  return (
    <section className={styles.hero}>
      <div className={styles.heroGlow} />
      <div className={styles.heroBands} aria-hidden="true" />
      <div className={styles.heroGrain} aria-hidden="true" />
      <div className={styles.heroFade} />

      <div className={styles.heroInner}>
        <div className={styles.heroCopy}>
          <div>
            <h1 className={styles.heroTitle}>
              Review code on GitHub or before you push
            </h1>
            <p className={styles.heroText}>
              Get pull request feedback on GitHub, or review local changes with Claude Code or Codex using the model you already work with.
            </p>
          </div>

          <div className={styles.heroButtons}>
            <a className={`${styles.btnPrimary} ${styles.workflowButton}`} href="#github-setup">Review GitHub pull requests</a>
            <Link className={`${styles.btnGhost} ${styles.workflowButton}`} href="/local-review">Review locally with Claude Code or Codex</Link>
          </div>
          <p className={styles.subtitle}>
            Delegated local reviews need no separate Pull Pilot provider API key. Your coding agent needs its normal access. Verify findings before applying fixes.
          </p>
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

    </section>
  );
}
