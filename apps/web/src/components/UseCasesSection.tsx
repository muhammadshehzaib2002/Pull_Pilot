import Link from 'next/link';
import { GITHUB_APP_INSTALL_URL } from '../utils/constants';
import { CLI_ARCHIVE_RELEASE, CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';
import { AI_PROVIDERS } from '../config/ai-providers';
import { CopyCodeBlock } from './CopyCodeBlock';
import styles from './landing.module.css';

const KEYED_PROVIDERS = AI_PROVIDERS.filter(provider => provider.requiresKey).map(provider => provider.label).join(', ');

const GITHUB_STEPS = [
  ['Install the GitHub App', 'Sign in with GitHub and pick the repositories to review.'],
  ['Add your AI key', `Bring your own key from ${KEYED_PROVIDERS}, or use an Ollama server.`],
  ['Open a pull request', 'Findings appear as comments on the PR and in your dashboard.'],
];

export function UseCasesSection() {
  const install = CLI_NPM_RELEASE.agentSkillsAvailable ? CLI_NPM_RELEASE.installCommand : CLI_ARCHIVE_RELEASE.installCommand;
  return (
    <section id="use-cases" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <h2 className={styles.title}>Get started</h2>
          <p className={styles.subtitle}>Use one or both. Each needs a short setup.</p>
        </div>
        <div className={styles.workflowGrid}>
          <article id="local-review-install" className={`${styles.workflowCard} ${styles.localWorkflowCard}`}>
            <div>
              <h3 className={styles.workflowTitle}>Review locally with your coding agent</h3>
              <p className={styles.subtitle}>Uses your agent’s own model, so no extra API key.</p>
            </div>
            {!CLI_NPM_RELEASE.agentSkillsAvailable && <p className={styles.stepDesc}>Agent skills need the {CLI_ARCHIVE_RELEASE.version} archive: <Link href="/local-review#install-archive" className={styles.inlineLink}>download it first</Link>.</p>}
            <ol className={styles.quickStartSteps}>
              <li><CopyCodeBlock label="1. Install Pull Pilot" text={install} /></li>
              <li><CopyCodeBlock label="2. Install agent skills" text={LOCAL_REVIEW.agentInstallCommand} /></li>
              <li><CopyCodeBlock label="3. Ask your agent" text={LOCAL_REVIEW.reviewRequest} /></li>
            </ol>
            <p className={styles.stepDesc}>Local reviews don’t post to GitHub or use dashboard rules.</p>
            <Link href="/local-review#install-cli" className={`${styles.btnPrimary} ${styles.workflowButton}`}>Install Pull Pilot CLI</Link>
          </article>
          <article id="github-setup" className={styles.workflowCard}>
            <div>
              <h3 className={styles.workflowTitle}>Review GitHub pull requests</h3>
              <p className={styles.subtitle}>Automatic review on every new or updated PR.</p>
            </div>
            <ol className={styles.steps} style={{ listStyle: 'none', padding: 0 }}>
              {GITHUB_STEPS.map(([title, text], index) => (
                <li key={title} className={styles.step}>
                  <div className={styles.stepHead}>
                    <span className={styles.stepNum}>{String(index + 1).padStart(2, '0')}</span>
                    <div><p className={styles.stepTitle}>{title}</p><p className={styles.stepDesc}>{text}</p></div>
                  </div>
                </li>
              ))}
            </ol>
            <a href={GITHUB_APP_INSTALL_URL} className={`${styles.btnPrimary} ${styles.workflowButton}`}>Install GitHub App</a>
          </article>
        </div>
      </div>
    </section>
  );
}
