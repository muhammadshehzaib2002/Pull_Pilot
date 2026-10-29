'use client';

import { Terminal, GitBranch } from 'lucide-react';
import Link from 'next/link';
import { GITHUB_APP_INSTALL_URL } from '../utils/constants';
import { useAuth } from '../lib/useAuth';
import { Navbar } from '../components/Navbar';
import { LandingHero } from '../components/LandingHero';
import { LandingHighlights } from '../components/LandingHighlights';
import { LocalReviewDownload } from '../components/LocalReviewDownload';
import { AudienceSection } from '../components/AudienceSection';
import { MarqueeShowcase } from '../components/MarqueeShowcase';
import { InteractiveDiffPlayground } from '../components/InteractiveDiffPlayground';
import { BentoFeatures } from '../components/BentoFeatures';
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

      <LandingHero />
      <LocalReviewDownload />
      <LandingHighlights />
      <AudienceSection />
      <BentoFeatures />

      {/* Interactive PR diff review simulator, then the example findings */}
      <InteractiveDiffPlayground />
      <MarqueeShowcase />

      <ComparisonSection />
      <UseCasesSection />

      <FaqAccordion />

      <section className={styles.section} style={{ paddingTop: 0 }}>
        <div className={styles.sectionInner}>
          <div className={styles.cta}>
            <span className={styles.label}>Your next review starts with a short request</span>
            <h2 className={styles.title}>Add the skills. Ask your agent.</h2>
            <p className={styles.subtitle} style={{ color: 'rgba(255,255,255,0.7)' }}>
              Install Pull Pilot and your agent’s skills, then say “Review my changes with Pull Pilot”. Delegated local review uses your agent’s model. For automatic GitHub PR feedback, install the GitHub App and configure your provider.
            </p>
            <div className={styles.heroButtons} style={{ justifyContent: 'center' }}>
              <Link href="/local-review#install-cli" className={styles.btnPrimary}>
                <Terminal size={18} aria-hidden="true" /> Install Pull Pilot CLI
              </Link>
              <a href={GITHUB_APP_INSTALL_URL} target="_blank" rel="noopener noreferrer" className={styles.btnGhost}>
                <GitBranch size={18} /> Install GitHub App
              </a>
              <Link href="/local-review" className={styles.btnGhost}>Set up local review</Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
