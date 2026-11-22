'use client';

import { useRef } from 'react';
import { useAuth } from '../lib/useAuth';
import { useScrollReveal } from '../lib/useScrollReveal';
import { Navbar } from '../components/Navbar';
import { LandingHero } from '../components/LandingHero';
import { LandingHighlights } from '../components/LandingHighlights';
import { ReviewToolsSection } from '../components/ReviewToolsSection';
import { UseCasesSection } from '../components/UseCasesSection';
import { FaqAccordion } from '../components/FaqAccordion';
import { Footer } from '../components/Footer';
import styles from '../components/landing.module.css';

/** Headings and cards that fade in as they scroll into view. */
const REVEAL = ['sectionHead', 'toolCard', 'workflowCard', 'faqItem', 'stat']
  .map(name => `.${styles[name]}`).join(', ');

export default function HomePage() {
  const { user } = useAuth(false);
  const main = useRef<HTMLElement>(null);
  useScrollReveal(main, REVEAL);

  return (
    <div className={styles.page}>
      <Navbar user={user} />

      <main id="main-content" tabIndex={-1} ref={main}>
        <LandingHero />
        <LandingHighlights />
        <ReviewToolsSection />
        <UseCasesSection />
        <FaqAccordion />
      </main>

      <Footer />
    </div>
  );
}
