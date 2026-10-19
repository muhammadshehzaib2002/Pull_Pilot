'use client';

import Link from 'next/link';
import { AI_PROVIDERS } from '../config/ai-providers';
import { codeHandlingSummary } from '../config/privacy';
import { GITHUB_REPO_URL } from '../config/brand';

export function BentoFeatures() {
  const features = [
    ['Encrypted credentials', 'Provider credentials are encrypted at rest with AES-256-GCM and bound to their owner and provider.'],
    ['Repository rules', 'Use .aipr.yml to set guidelines, ignored files and a severity threshold.'],
    ['Review history', 'Follow queued reviews, inspect findings and record feedback in the dashboard.'],
    ['Bounded repository context', 'The reviewer can read related JS/TS imports, callers and tests within configured limits. Coverage can be partial.'],
    ['Code handling', codeHandlingSummary()],
  ];
  return <section id="why-pullpilot" style={{ scrollMarginTop: '6rem', maxWidth: 1200, margin: '0 auto', padding: '4rem 1.5rem' }}>
    <h2>What Pull Pilot supports</h2>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '1.5rem', marginTop: '2rem' }}>
      <article className="aceternity-glow-card" style={{ padding: '1.5rem' }}>
        <h3>Choose your AI provider</h3>
        <ul>{AI_PROVIDERS.map(provider => <li key={provider.value}>{provider.label}{provider.value === 'OLLAMA' ? ' (operator-configured server)' : ''}</li>)}</ul>
        <p>Cloud providers require your own key. Model selection is configured by the deployment operator; availability and review time depend on the provider.</p>
        <Link href="/vault">Configure your provider</Link>
      </article>
      {features.map(([title, text]) => <article key={title} className="aceternity-glow-card" style={{ padding: '1.5rem' }}>
        <h3>{title}</h3><p>{text}</p>
      </article>)}
    </div>
    <p style={{ marginTop: '1.5rem' }}><a href={GITHUB_REPO_URL}>Inspect the source and self-hosting instructions</a>.</p>
  </section>;
}
