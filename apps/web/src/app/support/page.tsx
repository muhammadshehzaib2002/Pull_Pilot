'use client';

import Link from 'next/link';
import { HelpCircle, Mail, MessageSquare, BookOpen, ExternalLink } from 'lucide-react';
import { PublicPageShell } from '../../components/PublicPageShell';
import { codeRetentionFaq } from '../../config/privacy';
import { SOURCE_REPO_URL } from '../../config/brand';

const FAQS = [
  {
    q: 'How does PullPilot review my pull requests?',
    a: 'When you open or update a PR, GitHub sends a webhook event to PullPilot. Our backend analyzes the diff, applies your custom .aipr.yml rules, and posts inline suggestions directly to the modified lines of code on GitHub.',
  },
  {
    q: 'Is my proprietary code stored or used to train AI models?',
    a: codeRetentionFaq(),
  },
  {
    q: 'How do I ignore certain files (like lockfiles or dist/)?',
    a: 'Add a .aipr.yml or .github/.aipr.yml file to the root of your repository with an ignore list, e.g.:\n\nignore:\n  - "dist/**"\n  - "package-lock.json"\n  - "*.min.js"',
  },
  {
    q: 'Where can I check my review usage?',
    a: 'Your dashboard shows your public and private review counts for the month. Both are unlimited, and you can connect multiple private repositories without upgrading. You provide your own AI provider key and pay any provider charges directly.',
  },
  {
    q: 'Can I review before pushing with Claude Code, Codex or another coding assistant?',
    a: 'Yes. Install the local CLI and use delegated review with your coding agent’s model. No separate Pull Pilot provider API key or GitHub App installation is required. Your agent still needs its normal access. Use the local review setup guide for commands and a prompt.',
  },
  {
    q: 'Can I use my own OpenAI, Gemini, or Claude API key?',
    a: 'Yes! Navigate to the API Key Vault on your dashboard, enter your API key, and select your preferred provider. Your key is stored with AES-256-GCM encryption.',
  },
];

export default function SupportPage() {
  return (
    <PublicPageShell wide>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', color: 'var(--accent)', marginBottom: '1rem' }}>
          <HelpCircle size={18} />
          <span className="section-label" style={{ color: 'var(--accent)' }}>Help & Documentation</span>
        </div>

        <h1 className="public-page-title">Support Center</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', marginBottom: '3rem' }}>
          Need assistance or have questions about PullPilot? We are here to help.
          {' '}<Link href="/local-review" style={{ color: 'var(--accent)' }}>Set up local review with Claude Code, Codex or another coding assistant.</Link>
        </p>

        {/* Contact Channels */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '1.25rem', marginBottom: '4rem' }}>
          <div className="glass-card">
            <Mail size={22} color="var(--accent)" style={{ marginBottom: '0.75rem' }} />
            <h3 className="card-title" style={{ marginBottom: '0.25rem' }}>Email Support</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '1rem' }}>
              Direct email support with our engineering team.
            </p>
            <a href="mailto:support@shehzaib.com" className="btn-secondary" style={{ fontSize: '0.82rem', display: 'inline-block' }}>
              support@shehzaib.com
            </a>
          </div>

          <div className="glass-card">
            <MessageSquare size={22} color="var(--accent)" style={{ marginBottom: '0.75rem' }} />
            <h3 className="card-title" style={{ marginBottom: '0.25rem' }}>GitLab Issues</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '1rem' }}>
              Report bugs or request features on GitLab.
            </p>
            <a
              href={`${SOURCE_REPO_URL}/-/issues`}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary"
              style={{ fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              Open an Issue <ExternalLink size={12} />
            </a>
          </div>

          <div className="glass-card">
            <BookOpen size={22} color="var(--accent)" style={{ marginBottom: '0.75rem' }} />
            <h3 className="card-title" style={{ marginBottom: '0.25rem' }}>Repository Guide</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '1rem' }}>
              Configuration recipes and sample .aipr.yml.
            </p>
            <a
              href={`${SOURCE_REPO_URL}#readme`}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary"
              style={{ fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              Read Docs <ExternalLink size={12} />
            </a>
          </div>
        </div>

        {/* FAQs */}
        <div>
          <h2 style={{ fontSize: '1.75rem', marginBottom: '1.5rem', color: 'var(--text-primary)' }}>Frequently Asked Questions</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {FAQS.map((faq, idx) => (
              <div key={idx} className="glass-card" style={{ padding: '1.5rem' }}>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 600, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
                  {faq.q}
                </h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', whiteSpace: 'pre-line', lineHeight: 1.6 }}>
                  {faq.a}
                </p>
              </div>
            ))}
          </div>
        </div>
    </PublicPageShell>
  );
}
