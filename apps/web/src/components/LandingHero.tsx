import Link from 'next/link';
import { GitBranch, Terminal } from 'lucide-react';
import { CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';
import { ReviewBriefPreview } from './ReviewBriefPreview';
import styles from './landing.module.css';

export function LandingHero() {
  return (
    <section className={styles.hero} aria-labelledby="landing-title">
      <div className={styles.heroInner}>
        <div className={styles.heroCopy}>
          <h1 id="landing-title" className={styles.heroTitle}>Code review before you push.</h1>
          <p className={styles.heroText}>Review changes in your coding agent or on GitHub. Inspect the finding, follow it to the code, and decide what to change.</p>
          <div className={styles.heroButtons}>
            <Link className={`${styles.btnPrimary} ${styles.workflowButton}`} href="/local-review#install-cli"><Terminal size={16} aria-hidden="true" /> Set up agent review</Link>
            <a className={`${styles.btnGhost} ${styles.workflowButton}`} href="#github-setup"><GitBranch size={16} aria-hidden="true" /> Review GitHub pull requests</a>
          </div>
          {!CLI_NPM_RELEASE.agentSkillsAvailable && <p className={styles.heroFootnote}>Agent skills need CLI {LOCAL_REVIEW.minimumAgentVersion}+. <Link href="/local-review#install-archive" className={styles.inlineLink}>Install the archive</Link> or <Link href="/local-review#build-from-source" className={styles.inlineLink}>build from source</Link>.</p>}
          <div className={styles.heroSupport}>
            <Link className={styles.inlineLink} href="/local-review">Review locally with your coding assistant</Link>
            <span>Uses your agent’s model access.</span>
          </div>
        </div>
        <div className={styles.heroPreview}><ReviewBriefPreview /></div>
      </div>
    </section>
  );
}
