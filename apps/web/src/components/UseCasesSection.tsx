import Link from 'next/link';
import { GITHUB_APP_INSTALL_URL } from '../utils/constants';
import { CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';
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
            Start with agent skills for local review before pushing, or install the GitHub App for pull request feedback. Setup is required for either workflow.
          </p>
        </div>
        <div className={styles.workflowGrid}>
          <article className={`${styles.workflowCard} ${styles.localWorkflowCard}`}>
            <div>
              <span className={styles.label}>Start here · Before you push</span>
              <h3 className={styles.workflowTitle}>Review locally with your coding agent</h3>
              <p className={styles.subtitle}>Install the skills once, then just ask. Your agent reviews with its own model, with no separate Pull Pilot provider API key.</p>
            </div>
            <ol className={styles.steps} style={{ listStyle: 'none', padding: 0 }}>
              {[
                ['Install the CLI from npm', `Run ${CLI_NPM_RELEASE.installCommand}. Git and a supported Node.js version are required.`],
                ['Install your agent’s skills', `From your Git project’s root, run ${LOCAL_REVIEW.agentInstallCommand}, or replace all with your agent’s name. Requires CLI ${LOCAL_REVIEW.minimumAgentVersion} or newer.`],
                ['Open your agent and ask', `Start a new session in your project and say: “${LOCAL_REVIEW.reviewRequest}”. Your agent investigates the changes and reports findings and file coverage.`],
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
              <Link href="/local-review#install-cli" className={`${styles.btnPrimary} ${styles.workflowButton}`}>Install Pull Pilot CLI</Link>
              <Link href="/local-review" className={`${styles.btnGhost} ${styles.workflowButton}`}>Set up local review</Link>
            </div>
          </article>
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
        </div>
      </div>
    </section>
  );
}
