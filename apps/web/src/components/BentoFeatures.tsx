'use client';

import Link from 'next/link';
import { AI_PROVIDERS } from '../config/ai-providers';
import { codeHandlingSummary } from '../config/privacy';
import { SOURCE_REPO_URL } from '../config/brand';
import styles from './landing.module.css';

export function BentoFeatures() {
  const features = [
    { title: 'Encrypted credentials', text: 'Provider credentials are encrypted at rest with AES-256-GCM and bound to their owner and provider.' },
    { title: 'Repository rules', text: 'Use .aipr.yml to set guidelines, ignored files and a severity threshold.' },
    { title: 'Review history', text: 'Follow queued reviews, inspect findings and record feedback in the dashboard.' },
    { title: 'Repository context', text: 'The reviewer starts with related imports, callers and tests, then finds, searches and reads further files it needs at the reviewed commit, within fixed limits. Coverage can be partial and is shown on each review.' },
    { title: 'Code handling', text: codeHandlingSummary() },
  ];
  return (
    <section id="why-pullpilot" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <h2 className={styles.title}>What Pull Pilot supports</h2>
          <p className={styles.subtitle}>
            A GitHub App that reads the diff and related code, applies your repository rules, and posts findings for a developer to verify.
          </p>
        </div>
        <div className={styles.featureGrid}>
          <article className={styles.providerFeature}>
            <h3 className={styles.cardTitle} style={{ fontSize: 16 }}>Choose your AI provider</h3>
            <div className={styles.featureDescription}>
              <ul className={styles.featureList}>
                {AI_PROVIDERS.map(provider => (
                  <li key={provider.value}>
                    {provider.label}{provider.value === 'OLLAMA' ? ' (operator-configured server)' : ''}
                  </li>
                ))}
              </ul>
              <p className={styles.cardText}>
                Cloud providers require your own key. Model selection is configured by the deployment operator; availability and review time depend on the provider.
              </p>
              <Link href="/vault" className={styles.inlineLink}>Configure your provider</Link>
            </div>
          </article>
          <div className={styles.featureDetails}>
            {features.map(({ title, text }) => (
              <article key={title} className={styles.featureCell}>
                <h3 className={styles.cardTitle}>{title}</h3>
                <p className={styles.cardText}>{text}</p>
              </article>
            ))}
          </div>
        </div>
        <p className={styles.centerNote}>
          <a href={SOURCE_REPO_URL} className={styles.inlineLink}>Inspect the source and self-hosting instructions</a>.
        </p>
      </div>
    </section>
  );
}
