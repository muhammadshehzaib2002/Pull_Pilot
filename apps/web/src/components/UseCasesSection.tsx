import Link from 'next/link';
import { GITHUB_APP_INSTALL_URL } from '../utils/constants';
import { CLI_RELEASE } from '../config/cli-release';
import styles from './landing.module.css';

const STEPS = [
  {
    title: 'Sign in and install the GitHub App',
    text: 'Sign in with GitHub and grant the GitHub App access to the repositories you want reviewed.',
  },
  {
    title: 'Configure your provider',
    text: 'Cloud providers require your own API key, saved in the API Key Vault. Ollama requires a server and model configured by your deployment operator.',
  },
  {
    title: 'Add repository rules',
    text: 'Optionally add .aipr.yml rules and exclusions to your repository.',
    codeLabel: '.aipr.yml',
    code: 'min_severity: medium\nignore:\n  - "dist/**"\n  - "package-lock.json"\nguidelines:\n  - "Never log secrets or PII"',
  },
  {
    title: 'Open a pull request',
    text: 'Open or update a pull request, then verify the findings in GitHub or review history.',
  },
];

export function UseCasesSection() {
  return (
    <section id="use-cases" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <span className={styles.label}>Quick start</span>
          <h2 className={styles.title}>Set up your review workflow</h2>
          <p className={styles.subtitle}>
            Choose where you want feedback: on a GitHub pull request or in your local workspace before pushing. Setup is required for either workflow.
          </p>
        </div>
        <div className={styles.workflowGrid}>
          <article id="github-setup" className={styles.workflowCard}>
            <div>
              <span className={styles.label}>On GitHub</span>
              <h3 className={styles.workflowTitle}>Review GitHub pull requests</h3>
              <p className={styles.subtitle}>Automatic feedback on new and updated PRs, with review history in your dashboard.</p>
            </div>
            <ol className={styles.steps} style={{ listStyle: 'none', padding: 0 }}>
              {STEPS.map((step, index) => (
                <li key={step.title} className={styles.step}>
                  <div className={styles.stepHead}>
                    <span className={styles.stepNum}>{String(index + 1).padStart(2, '0')}</span>
                    <div>
                      <p className={styles.stepTitle}>{step.title}</p>
                      <p className={styles.stepDesc}>{step.text}</p>
                    </div>
                  </div>
                  {step.code && (
                    <div>
                      <p className={styles.codeLabel}>{step.codeLabel}</p>
                      <pre className={styles.codeBlock}>{step.code}</pre>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <a href={GITHUB_APP_INSTALL_URL} className={`${styles.btnPrimary} ${styles.workflowButton}`}>Install GitHub App</a>
          </article>
          <article className={`${styles.workflowCard} ${styles.localWorkflowCard}`}>
            <div>
              <span className={styles.label}>Before you push</span>
              <h3 className={styles.workflowTitle}>Review locally with Claude Code or Codex</h3>
              <p className={styles.subtitle}>Keep your review in the coding agent you already use. No GitHub App installation is needed.</p>
            </div>
            <ol className={styles.steps} style={{ listStyle: 'none', padding: 0 }}>
              {[
                ['Download and install the CLI', 'Download the standalone package and install it with npm. No source checkout, build, database, or Redis service is needed to run local reviews.'],
                ['Open your project in Claude Code or Codex', 'Use delegated review so your coding agent reviews with its own model. No separate Pull Pilot provider API key is needed.'],
                ['Review your changes before pushing', 'Review workspace changes, a commit, or a branch comparison. Pull Pilot supplies file selection and rules; your agent investigates and reports findings.'],
              ].map(([title, text], index) => (
                <li key={title} className={styles.step}>
                  <div className={styles.stepHead}>
                    <span className={styles.stepNum}>{String(index + 1).padStart(2, '0')}</span>
                    <div><p className={styles.stepTitle}>{title}</p><p className={styles.stepDesc}>{text}</p></div>
                  </div>
                </li>
              ))}
            </ol>
            <p className={styles.subtitle}>Local reviews do not include hosted repository context discovery, dashboard rules, or GitHub comment delivery.</p>
            <div className={styles.heroButtons}>
              <a href={CLI_RELEASE.downloadUrl} className={`${styles.btnPrimary} ${styles.workflowButton}`}>Download Pull Pilot CLI</a>
              <Link href="/local-review" className={`${styles.btnGhost} ${styles.workflowButton}`}>Set up local review</Link>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
