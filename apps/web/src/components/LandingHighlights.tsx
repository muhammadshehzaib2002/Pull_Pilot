import { AI_PROVIDERS } from '../config/ai-providers';
import { LINTER_COUNT } from '../config/review-tools';
import styles from './landing.module.css';

/** Product facts only; usage numbers stay out until they can be measured. */
const STATS = [
  { value: String(AI_PROVIDERS.length), label: 'AI providers', caption: 'Cloud APIs or local Ollama' },
  { value: String(LINTER_COUNT), label: 'Linters & scanners', caption: 'Run on the files you change' },
  { value: 'AES-256', label: 'Key encryption', caption: 'GCM, encrypted at rest' },
  { value: '.aipr.yml', label: 'Repository rules', caption: 'Guidelines and ignored files' },
  { value: 'AGPL', label: 'Open source', caption: 'Inspect it or self-host' },
];

export function LandingHighlights() {
  return (
    <section className={styles.section} aria-label="Highlights">
      <div className={styles.stats}>
        {STATS.map(stat => (
          <div key={stat.label} className={styles.stat}>
            <span className={styles.statValue}>{stat.value}</span>
            <p className={styles.statLabel}>{stat.label}</p>
            <p className={styles.statCaption}>{stat.caption}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
