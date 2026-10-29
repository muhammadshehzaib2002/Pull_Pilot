'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { BRAND_NAME } from '../config/brand';
import { codeRetentionFaq } from '../config/privacy';
import styles from './landing.module.css';

interface Faq {
  q: string;
  a: string;
  href?: string;
}

const FAQS: Faq[] = [
  {
    q: `How does ${BRAND_NAME} review pull requests?`,
    a: `When you open or update a PR, GitHub sends a secure webhook to ${BRAND_NAME}. Our backend fetches the diff, builds a dependency graph of your repository to pull in related files (callers, imports, tests), evaluates your .aipr.yml rules, and posts review comments where line locations can be verified, with a summary fallback. Suggested fixes need manual verification.`,
  },
  {
    q: 'Is my proprietary code stored or used to train AI models?',
    a: codeRetentionFaq(),
  },
  {
    q: 'How do I ignore certain files like generated lockfiles or dist directories?',
    a: 'Add a `.aipr.yml` file to the root of your repository with an ignore list:\n\n```yaml\nignore:\n  - "dist/**"\n  - "package-lock.json"\n  - "*.min.js"\n```',
  },
  {
    q: 'Can I review code with Claude Code, Codex or another coding assistant before pushing?',
    href: '/local-review',
    a: 'Yes. Install the local Pull Pilot CLI and open your project in Claude Code, Codex or another coding assistant. Delegated review supplies file selection and rules while your coding agent reviews with its own model. No separate Pull Pilot provider API key or GitHub App installation is needed. Visit the local review guide for setup. Local reviews do not include hosted repository context discovery, dashboard rules, or GitHub comment delivery.',
  },
  {
    q: 'Do I need my own AI API key?',
    a: 'Delegated local review with Claude Code, Codex or another coding assistant uses your coding agent’s model and needs no separate Pull Pilot provider API key; your agent still needs its normal access. Hosted reviews and direct CLI reviews using cloud providers require your own provider key. Hosted keys go in the API Key Vault; direct CLI keys are configured locally. Local Ollama needs no key, but the deployment operator must configure a reachable server and installed model. Hosted vault credentials are encrypted at rest using AES-256-GCM.',
  },
];

export function FaqAccordion() {
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  const toggle = (idx: number) => {
    setOpenIdx(openIdx === idx ? null : idx);
  };

  return (
    <section id="faq" className={styles.section}>
      <div className={styles.sectionInner}>
      <div className={styles.sectionHead}>
        <span className={styles.label}>FAQ</span>
        <h2 className={styles.title}>Frequently Asked Questions</h2>
        <p className={styles.subtitle}>
          Everything you need to know about PullPilot AI PR Reviewer and GitHub App integration.
        </p>
      </div>

      <div className={styles.faqList}>
        {FAQS.map((faq, idx) => {
          const isOpen = openIdx === idx;
          return (
            <div key={idx} className={styles.faqItem}>
              <button
                onClick={() => toggle(idx)}
                className={styles.faqQuestion}
                aria-expanded={isOpen}
              >
                <span>{faq.q}</span>
                <ChevronDown
                  size={18}
                  style={{
                    color: 'rgba(255,255,255,0.5)',
                    transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s ease',
                    flexShrink: 0,
                    marginLeft: '1rem',
                  }}
                />
              </button>

              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeInOut' }}
                  >
                    <div className={styles.faqAnswer}>{faq.a}</div>
                    {faq.href && <Link href={faq.href} className={styles.inlineLink}>Open the local review guide →</Link>}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
      </div>
    </section>
  );
}
