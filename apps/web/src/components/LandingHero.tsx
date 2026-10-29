'use client';

import Link from 'next/link';
import { CLI_NPM_RELEASE } from '../config/cli-release';
import { CopyCodeBlock } from './CopyCodeBlock';
import styles from './landing.module.css';

const GREEN = '#2bde5e';
const DIM = 'rgba(255,255,255,0.4)';
const TEXT = 'rgba(255,255,255,0.85)';
const TAG = '#a78bfa';
const RUN = '#f472b6';
const VALUE = '#7ab4ff';

/** Illustrative delegated workflow; the coding agent performs the review. */
const LOG: { tone: 'cmd' | 'run' | 'ok' | 'rule' | 'text' | 'blank'; text: string; value?: string }[] = [
  { tone: 'cmd', text: 'pullpilot delegate preview' },
  { tone: 'ok', text: 'Selected local changes ·', value: '3 files' },
  { tone: 'cmd', text: 'pullpilot delegate rules -- src/auth/token.ts' },
  { tone: 'ok', text: 'Rules loaded from', value: '.aipr.yml' },
  { tone: 'cmd', text: 'pullpilot delegate diff -- src/auth/token.ts' },
  { tone: 'run', text: 'Ask your coding assistant to review the changes' },
  { tone: 'ok', text: 'Findings appear in your coding agent' },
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
            <span className={styles.agentBadge}>Claude Code + Codex · Local reviews</span>
            <h1 className={styles.heroTitle}>
              Review code on GitHub or before you push
            </h1>
            <p className={styles.heroText}>
              Get pull request feedback on GitHub, or review local changes with Claude Code, Codex or another coding assistant using the model you already work with.
            </p>
          </div>

          <div>
            <CopyCodeBlock label="Install with npm" text={CLI_NPM_RELEASE.installCommand} />
            <p className={styles.codeLabel}>PowerShell: <code>{CLI_NPM_RELEASE.powershellInstallCommand}</code></p>
          </div>
          <div className={styles.heroButtons}>
            <a className={`${styles.btnGhost} ${styles.workflowButton}`} href="#github-setup">Review GitHub pull requests</a>
          </div>
          <Link className={styles.inlineLink} href="/local-review">Review locally with your coding assistant →</Link>
          <p className={styles.subtitle}>
            Install with one npm command. No source checkout or Pull Pilot login needed for local review. Delegated reviews use your agent’s model with no separate provider API key.
          </p>
        </div>

        <div className={styles.terminal}>
          <div className={styles.terminalBar}>
            <span>Local review</span>
            <span style={{ color: DIM }}>Example workflow</span>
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
