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
            Setup is required. The service does not guarantee a review duration, bug-free code or a particular improvement in delivery speed.
          </p>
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
      </div>
    </section>
  );
}
