import Link from 'next/link';
import { Download, Terminal } from 'lucide-react';
import { CLI_RELEASE } from '../config/cli-release';
import { CopyCodeBlock } from './CopyCodeBlock';
import styles from './landing.module.css';

export function LocalReviewDownload() {
  return (
    <section id="local-review-download" className={styles.section} aria-labelledby="local-download-title">
      <div className={`${styles.sectionInner} ${styles.downloadPanel}`}>
        <div className={styles.downloadCopy}>
          <span className={styles.label}>Works with Claude Code and Codex</span>
          <h2 id="local-download-title" className={styles.title}>Catch issues before you push</h2>
          <p className={styles.heroText}>Download Pull Pilot here and review changes in your own project. You do not need to visit a source repository, clone the code, or install the GitHub App.</p>
          <ul className={styles.downloadBenefits}>
            <li>Review with your coding agent’s own model.</li>
            <li>No separate Pull Pilot provider API key for delegated review.</li>
            <li>Review changes or audit a full project, including unchanged files.</li>
          </ul>
          <div className={styles.heroButtons}>
            <a href={CLI_RELEASE.downloadUrl} className={`${styles.btnPrimary} ${styles.workflowButton}`}>
              <Download size={18} aria-hidden="true" /> Download Pull Pilot CLI
            </a>
            <Link href="/local-review" className={styles.btnGhost}>Claude Code &amp; Codex setup</Link>
          </div>
          <p className={styles.subtitle}>v{CLI_RELEASE.version} · Git and Node.js required · Your coding agent needs its normal access.</p>
        </div>
        <div className={styles.downloadInstall}>
          <span className={styles.label}><Terminal size={18} aria-hidden="true" /> Download → Install → Review</span>
          <p>After downloading, open a terminal in your download folder and run:</p>
          <CopyCodeBlock label="Install Pull Pilot" text={`npm install -g ./${CLI_RELEASE.filename}\npullpilot --version`} />
          <p>Then open your project in Claude Code or Codex and follow the <Link href="/local-review" className={styles.inlineLink}>delegated review guide</Link>.</p>
          <a href={CLI_RELEASE.checksumUrl} className={styles.inlineLink}>Download SHA-256 checksums →</a>
          <p>In PowerShell, use <code>npm.cmd</code> and <code>pullpilot.cmd</code> if script execution is blocked.</p>
        </div>
      </div>
    </section>
  );
}
