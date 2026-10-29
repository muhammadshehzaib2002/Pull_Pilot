'use client';

import Link from 'next/link';
import { CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';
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
  { tone: 'cmd', text: CLI_NPM_RELEASE.installCommand },
  { tone: 'cmd', text: LOCAL_REVIEW.agentInstallCommand },
  { tone: 'blank', text: '' },
  { tone: 'text', text: 'Open a new session in your coding agent and say:' },
  { tone: 'text', text: LOCAL_REVIEW.reviewRequest },
  { tone: 'run', text: 'Your agent selects changes, loads rules and investigates' },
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
            <span className={styles.agentBadge}>Agent skills · Local code review</span>
            <h1 className={styles.heroTitle}>
              Install Pull Pilot. Just ask your agent.
            </h1>
            <p className={styles.heroText}>
              Add Pull Pilot’s skills to your project, then review before you push with Claude Code, Codex or another coding agent using its own model.
            </p>
          </div>

          <div>
            {!CLI_NPM_RELEASE.agentSkillsAvailable && <p className={styles.heroText}><strong>npm is still on {CLI_NPM_RELEASE.version}.</strong> Agent skills need CLI {LOCAL_REVIEW.minimumAgentVersion}+: <Link href="/local-review#install-archive" className={styles.inlineLink}>install the 1.2.0 archive</Link> or <Link href="/local-review#build-from-source" className={styles.inlineLink}>build from source</Link> first.</p>}
            <p className={styles.codeLabel}>{CLI_NPM_RELEASE.agentSkillsAvailable ? 'Run in your Git project’s root:' : 'After installing the archive or source build, run in your Git project’s root:'}</p>
            <CopyCodeBlock label={CLI_NPM_RELEASE.agentSkillsAvailable ? 'Install CLI and agent skills' : 'Install agent skills after CLI 1.2.0'} text={CLI_NPM_RELEASE.agentSkillsAvailable ? `${CLI_NPM_RELEASE.installCommand}\n${LOCAL_REVIEW.agentInstallCommand}` : LOCAL_REVIEW.agentInstallCommand} />
            <p className={styles.codeLabel}>Then open a new agent session and say: <strong>{LOCAL_REVIEW.reviewRequest}</strong></p>
          </div>
          <div className={styles.heroButtons}>
            <Link className={`${styles.btnPrimary} ${styles.workflowButton}`} href="/local-review#install-cli">Set up agent review</Link>
            <a className={`${styles.btnGhost} ${styles.workflowButton}`} href="#github-setup">Review GitHub pull requests</a>
          </div>
          <Link className={styles.inlineLink} href="/local-review">Review locally with your coding assistant →</Link>
          <p className={styles.subtitle}>
            No Pull Pilot login or separate provider API key for delegated review. Your agent needs its normal model access. <Link href="/local-review#install-cli" className={styles.inlineLink}>CLI {LOCAL_REVIEW.minimumAgentVersion}+ required for agent skills.</Link>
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
