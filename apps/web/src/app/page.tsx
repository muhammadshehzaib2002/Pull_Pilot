'use client';

import { useAuth } from '../lib/useAuth';
import { Navbar } from '../components/Navbar';
import { LandingHero } from '../components/LandingHero';
import { LandingHighlights } from '../components/LandingHighlights';
import { LocalReviewDownload } from '../components/LocalReviewDownload';
import { BentoFeatures } from '../components/BentoFeatures';
import { ReviewToolsSection } from '../components/ReviewToolsSection';
import { ComparisonSection } from '../components/ComparisonSection';
import { UseCasesSection } from '../components/UseCasesSection';
import { FaqAccordion } from '../components/FaqAccordion';
import { Footer } from '../components/Footer';
import styles from '../components/landing.module.css';

export default function HomePage() {
  const { user } = useAuth(false);

  return (
    <div className={styles.page}>
      <Navbar user={user} />

      <main id="main-content" tabIndex={-1}>
        <LandingHero />
        <LandingHighlights />
        <LocalReviewDownload />
        <ReviewToolsSection />
        <BentoFeatures />
        <UseCasesSection />
        <ComparisonSection />
        <FaqAccordion />
      </main>

      <Footer />
    </div>
  );
}
