'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { BRAND_NAME } from '../config/brand';
import { codeRetentionFaq } from '../config/privacy';
import { CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';
import styles from './landing.module.css';

interface Faq {
  q: string;
  a: string;
  href?: string;
}

const FAQS: Faq[] = [
  {
    q: `How does ${BRAND_NAME} review pull requests?`,
    a: `When you open or update a PR, GitHub sends a secure webhook to ${BRAND_NAME}. Our backend fetches the diff, builds a dependency graph of your repository to pull in related files (callers, imports, tests), lets the reviewer search and read any further files it needs, runs the matching linters and security scanners, evaluates your .aipr.yml rules, and posts review comments where line locations can be verified, with a summary fallback. Suggested fixes need manual verification.`,
  },
  {
    q: `Can I ask ${BRAND_NAME} about a finding?`,
    a: `Yes. Mention @pullpilot in a pull request comment, or reply with a question under one of its findings. It can explain the finding, re-check it against more of your code, answer a question about the change, or record that the finding was wrong, which shows up in your review history. It answers the PR author and people with write access to the repository, within daily limits, using the repository owner’s AI provider.`,
  },
  {
    q: 'Can I switch off file reading, chat, feedback learning or the linters?',
    a: 'Yes, per repository in .aipr.yml:\n\n```yaml\ncontext:\n  enabled: false      # no file reading beyond the diff\nchat: false           # no answers to @pullpilot\npr_feedback: false    # no learning from reactions and replies\nlinters:\n  disabled: ["pylint", "typos"]   # or linters: false\n```\n\nFor pull request reviews the file is read from the base branch, so a pull request cannot change its own review settings.',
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
    a: `Yes. ${CLI_NPM_RELEASE.agentSkillsAvailable ? `Run ${CLI_NPM_RELEASE.installCommand}.` : `npm currently provides ${CLI_NPM_RELEASE.version}; install the 1.2.0 archive or build from source using the setup guide for the best agent experience.`} Run ${LOCAL_REVIEW.agentInstallCommand} from your Git project’s root, open a new coding agent session and say “${LOCAL_REVIEW.reviewRequest}”. Agent skills require CLI ${LOCAL_REVIEW.minimumAgentVersion}+; the setup guide also includes a manual fallback for older versions. Your agent uses its own model, with no separate Pull Pilot provider API key or GitHub App installation. Local reviews do not include hosted repository context discovery, dashboard rules, or GitHub comment delivery.`,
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
        <h2 className={styles.title}>Frequently asked questions</h2>
        <p className={styles.subtitle}>
          Agent skills, local reviews and GitHub App integration.
        </p>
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
