import Link from 'next/link';
import { Terminal } from 'lucide-react';
import { CLI_ARCHIVE_RELEASE, CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';
import { CopyCodeBlock } from './CopyCodeBlock';
import styles from './landing.module.css';

export function LocalReviewDownload() {
  return (
    <section id="local-review-download" className={styles.section} aria-labelledby="local-download-title">
      <div className={`${styles.sectionInner} ${styles.downloadPanel}`}>
        <div className={styles.downloadCopy}>
          <span className={styles.label}>Install skills, then just ask</span>
          <h2 id="local-download-title" className={styles.title}>Catch issues before you push</h2>
          <p className={styles.heroText}>Install the CLI, add the skills for your coding agent, and ask for a review in your own project.</p>
          <ul className={styles.downloadBenefits}>
            <li>Review with your coding agent’s own model.</li>
            <li>No separate Pull Pilot provider API key for delegated review.</li>
            <li>Review changes or audit a full project, including unchanged files.</li>
          </ul>
          <div className={styles.heroButtons}>
            <a href="#local-review-install" className={`${styles.btnPrimary} ${styles.workflowButton}`}>
              <Terminal size={18} aria-hidden="true" /> Install Pull Pilot CLI
            </a>
            <Link href="/local-review" className={styles.btnGhost}>Agent setup guide</Link>
          </div>
          <p className={styles.subtitle}>npm v{CLI_NPM_RELEASE.version} · Git and Node.js required · Your coding agent needs its normal access.</p>
        </div>
        <div id="local-review-install" className={styles.downloadInstall}>
          <span className={styles.label}><Terminal size={18} aria-hidden="true" /> Three steps to agent review</span>
          {!CLI_NPM_RELEASE.agentSkillsAvailable && <p><strong>Use the {CLI_ARCHIVE_RELEASE.version} archive or a source build for agent skills today.</strong> npm currently provides {CLI_NPM_RELEASE.version}. <Link href="/local-review#install-archive" className={styles.inlineLink}>Download and install the archive</Link>, or <Link href="/local-review#build-from-source" className={styles.inlineLink}>build from source</Link>.</p>}
          <ol className={styles.quickStartSteps}>
            <li>
              {!CLI_NPM_RELEASE.agentSkillsAvailable && <p>Download the archive from the guide, then run this from your download folder:</p>}
              <CopyCodeBlock label="1. Install Pull Pilot" text={CLI_NPM_RELEASE.agentSkillsAvailable ? CLI_NPM_RELEASE.installCommand : CLI_ARCHIVE_RELEASE.installCommand} />
            </li>
            <li>
              <p>From your Git project’s root:</p>
              <CopyCodeBlock label="2. Install agent skills" text={LOCAL_REVIEW.agentInstallCommand} />
              <p>Or install for one agent: <code>pullpilot agents install codex</code> (also <code>claude</code>, <code>copilot</code>, <code>gemini</code>, <code>windsurf</code>, <code>cursor</code> or <code>cline</code>).</p>
            </li>
            <li>
              <p>Open your project in your agent and start a new session:</p>
              <CopyCodeBlock label="3. Ask your agent" text={LOCAL_REVIEW.reviewRequest} />
            </li>
          </ol>
          <p>Agent skills require CLI {LOCAL_REVIEW.minimumAgentVersion}+. See the <Link href="/local-review#install-cli" className={styles.inlineLink}>installation options</Link>.</p>
          <p>In PowerShell, use <code>npm.cmd</code> and <code>pullpilot.cmd</code> if script execution is blocked.</p>
        </div>
      </div>
    </section>
  );
}
