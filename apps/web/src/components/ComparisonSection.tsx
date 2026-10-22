import styles from './landing.module.css';

const ROWS = [
  ['GitHub feedback', 'Inline review comments where locations can be verified, with a summary fallback.'],
  ['Suggested fixes', 'Read-only advice for manual review; no automatic patches or merge protection.'],
  ['Tests', 'Test-gap suggestions and editable drafts. Execution requires the opt-in owner CI workflow.'],
  ['Provider costs', 'Cloud usage is billed by your provider. Local Ollama uses your own server resources.'],
];

export function ComparisonSection() {
  return (
    <section id="compare" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <span className={styles.label}>Review coverage</span>
          <h2 className={styles.title}>Know what a review covers</h2>
          <p className={styles.subtitle}>
            Pull Pilot reviews GitHub changes and supplies findings for a developer to verify. It can miss bugs and report false positives.
          </p>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Capability</th><th>Current behavior</th></tr></thead>
            <tbody>
              {ROWS.map(([capability, behavior]) => (
                <tr key={capability}><td>{capability}</td><td>{behavior}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
