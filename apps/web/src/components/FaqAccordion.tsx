'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { BRAND_NAME } from '../config/brand';
import { codeRetentionFaq } from '../config/privacy';
import styles from './landing.module.css';

interface Faq {
  q: string;
  a: string;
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
    q: 'Do I need my own AI API key?',
    a: 'Cloud providers require your own OpenAI, Gemini, Claude, xAI Grok, Groq or DeepSeek key in the API Key Vault. Local Ollama needs no key, but the deployment operator must configure a reachable server and installed model. Stored credentials are encrypted at rest using AES-256-GCM.',
  },
  {
    q: 'So what exactly am I paying $2/month for?',
    a: 'Only the review engine. Your AI provider bills you directly at their own rate, and we add zero markup. The $2/month (or $10/year) platform fee covers the review pipeline, queue, GitHub App, inline suggestions, .aipr.yml rules, and review history.',
  },
  {
    q: 'What is included in the Free tier?',
    a: 'The Free tier gives you unlimited reviews on all public open-source repositories and up to 50 reviews per month on private repositories, with zero watermarks or credit cards required.',
  },
  {
    q: 'What is the difference between monthly and annual billing?',
    a: 'Monthly is $2/month ($24/year). Annual is $10/year — that is just $0.83/month, saving you $14 every year.',
  },
  {
    q: 'How does billing work?',
    a: 'Paid plans are billed securely through Polar, our merchant of record, which handles payment processing, taxes, and invoicing. You can upgrade, downgrade, or cancel anytime from the billing page. Your AI token usage is billed separately by your AI provider, never through us.',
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
