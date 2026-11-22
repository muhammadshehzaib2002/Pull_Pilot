'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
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
    q: `How does ${BRAND_NAME} review a pull request?`,
    a: 'It reads the change and the code it depends on, runs the matching linters, applies your .aipr.yml rules and comments on the lines it flags. It can miss bugs and flag things that are fine, so a developer checks each finding.',
  },
  {
    q: 'Do I need my own AI API key?',
    a: 'For GitHub reviews, yes: a cloud provider key (stored encrypted), or an Ollama server set up by your operator. Reviews in your coding agent use the agent’s own access, so no extra key.',
  },
  {
    q: 'Is my code stored or used to train AI models?',
    a: codeRetentionFaq(),
  },
  {
    q: `Can I ask ${BRAND_NAME} about a finding?`,
    a: 'Yes. Mention @pullpilot in the PR, or reply under a finding with a question. It answers the PR author and people with write access.',
  },
  {
    q: 'How do I ignore files or switch features off?',
    a: 'Add .aipr.yml to your repository:\n\n```yaml\nignore: ["dist/**", "package-lock.json"]\ncontext: { enabled: false }   # no file reading\nchat: false\npr_feedback: false\nlinters: { disabled: ["pylint"] }\n```',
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
        <h2 className={styles.title}>Frequently asked questions</h2>
      </div>

      <div className={styles.faqList}>
        {FAQS.map((faq, idx) => {
          const isOpen = openIdx === idx;
          return (
            <div key={idx} className={`${styles.faqItem} ${isOpen ? styles.faqItemOpen : ''}`}>
              <button
                onClick={() => toggle(idx)}
                className={styles.faqQuestion}
                aria-expanded={isOpen}
                aria-controls={`faq-answer-${idx}`}
              >
                <span>{faq.q}</span>
                <ChevronDown size={18} aria-hidden="true" className={styles.faqChevron} />
              </button>

              {/* Kept in the page so it can animate; inert and aria-hidden while closed. */}
              <div id={`faq-answer-${idx}`} className={styles.faqPanel} inert={!isOpen} aria-hidden={!isOpen}>
                <div className={styles.faqPanelInner}>
                  <div className={styles.faqAnswer}>{faq.a}</div>
                  {faq.href && <Link href={faq.href} className={styles.inlineLink}>Open the local review guide</Link>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      </div>
    </section>
  );
}
