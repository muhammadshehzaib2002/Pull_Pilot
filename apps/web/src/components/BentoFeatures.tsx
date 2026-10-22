'use client';

import Link from 'next/link';
import { Cpu, KeyRound, ListChecks, History, Network, ShieldCheck } from 'lucide-react';
import { AI_PROVIDERS } from '../config/ai-providers';
import { codeHandlingSummary } from '../config/privacy';
import { GITHUB_REPO_URL } from '../config/brand';
import styles from './landing.module.css';

export function BentoFeatures() {
  const features = [
    { icon: KeyRound, title: 'Encrypted credentials', text: 'Provider credentials are encrypted at rest with AES-256-GCM and bound to their owner and provider.' },
    { icon: ListChecks, title: 'Repository rules', text: 'Use .aipr.yml to set guidelines, ignored files and a severity threshold.' },
    { icon: History, title: 'Review history', text: 'Follow queued reviews, inspect findings and record feedback in the dashboard.' },
    { icon: Network, title: 'Bounded repository context', text: 'The reviewer can read related JS/TS imports, callers and tests within configured limits. Coverage can be partial.' },
    { icon: ShieldCheck, title: 'Code handling', text: codeHandlingSummary() },
  ];
  return (
    <section id="why-pullpilot" className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <span className={styles.label}>Core features</span>
          <h2 className={styles.title}>What Pull Pilot supports</h2>
          <p className={styles.subtitle}>
            A GitHub App that reads the diff and related code, applies your repository rules, and posts findings for a developer to verify.
          </p>
        </div>
        <div className={styles.featureGrid}>
          <article className={styles.featureCell}>
            <div className={styles.featureIcon}><Cpu size={22} /></div>
            <h3 className={styles.cardTitle} style={{ fontSize: 16 }}>Choose your AI provider</h3>
            <ul className={styles.featureList}>
              {AI_PROVIDERS.map(provider => (
                <li key={provider.value} className={styles.chip}>
                  {provider.label}{provider.value === 'OLLAMA' ? ' (operator-configured server)' : ''}
                </li>
              ))}
            </ul>
            <p className={styles.cardText}>
              Cloud providers require your own key. Model selection is configured by the deployment operator; availability and review time depend on the provider.
            </p>
            <Link href="/vault" className={styles.inlineLink}>Configure your provider</Link>
          </article>
          {features.map(({ icon: Icon, title, text }) => (
            <article key={title} className={styles.featureCell}>
              <div className={styles.featureIcon}><Icon size={22} /></div>
              <h3 className={styles.cardTitle} style={{ fontSize: 16 }}>{title}</h3>
              <p className={styles.cardText}>{text}</p>
            </article>
          ))}
        </div>
        <p className={styles.centerNote}>
          <a href={GITHUB_REPO_URL} className={styles.inlineLink}>Inspect the source and self-hosting instructions</a>.
        </p>
      </div>
    </section>
  );
}
