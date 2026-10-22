import styles from './landing.module.css';

const EXAMPLES = [
  ['Input handling', 'A finding may ask whether a changed input path still enforces the required validation.'],
  ['Concurrency', 'A finding may identify a sequence of overlapping operations that needs a regression test.'],
  ['Error handling', 'A finding may point to a removed failure path and describe which caller contract to check.'],
];

export function MarqueeShowcase() {
  return (
    <section className={styles.section} style={{ paddingTop: 0 }}>
      <div className={styles.sectionInner} style={{ gap: 24 }}>
        <div className={styles.sectionHead}>
          <h3 className={styles.cardTitle}>Feedback to investigate</h3>
          <p className={styles.subtitle}>Illustrative examples, not customer results or measured detection guarantees.</p>
        </div>
        <div className={styles.miniGrid}>
          {EXAMPLES.map(([title, text]) => (
            <article key={title} className={styles.panel}>
              <h3 className={styles.cardTitle} style={{ fontSize: 16 }}>{title}</h3>
              <p className={styles.cardText}>{text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
