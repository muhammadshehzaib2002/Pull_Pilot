'use client';

import { useState } from 'react';
import Link from 'next/link';
import { GitBranch, CheckCircle2, ArrowRight } from 'lucide-react';
import { BACKEND_URL, GITHUB_APP_INSTALL_URL } from '../utils/constants';
import { useAuth } from '../lib/useAuth';
import { Navbar } from '../components/Navbar';
import { LandingHero } from '../components/LandingHero';
import { LandingHighlights } from '../components/LandingHighlights';
import { AudienceSection } from '../components/AudienceSection';
import { MarqueeShowcase } from '../components/MarqueeShowcase';
import { InteractiveDiffPlayground } from '../components/InteractiveDiffPlayground';
import { BentoFeatures } from '../components/BentoFeatures';
import { ComparisonSection } from '../components/ComparisonSection';
import { UseCasesSection } from '../components/UseCasesSection';
import { FaqAccordion } from '../components/FaqAccordion';
import { UpgradeButton } from '../components/UpgradeButton';
import { Footer } from '../components/Footer';
import styles from '../components/landing.module.css';

function Check({ children }: { children: React.ReactNode }) {
  return <li><CheckCircle2 size={17} /> <span>{children}</span></li>;
}

export default function HomePage() {
  const { user } = useAuth(false);
  const [annualBilling, setAnnualBilling] = useState(false);

  return (
    <div className={styles.page}>
      <Navbar user={user} />

      <LandingHero />
      <LandingHighlights />
      <AudienceSection />
      <BentoFeatures />

      {/* Interactive PR diff review simulator, then the example findings */}
      <InteractiveDiffPlayground />
      <MarqueeShowcase />

      <ComparisonSection />
      <UseCasesSection />

      <section id="pricing" className={styles.section}>
        <div className={styles.sectionInner}>
          <div className={styles.sectionHead}>
            <span className={styles.label}>Platform fee only — zero AI markup</span>
            <h2 className={styles.title}>You pay for the AI. We charge for the platform.</h2>
            <p className={styles.subtitle}>
              Cloud reviews use your own provider key — billed straight to you by
              that provider. We add nothing to your AI spend. All you pay here is the review engine itself.
            </p>
          </div>

          <div className={styles.billingSwitch}>
            <button
              onClick={() => setAnnualBilling(false)}
              className={`${styles.billingBtn} ${!annualBilling ? styles.billingBtnActive : ''}`}
            >
              Monthly Billing
            </button>
            <button
              onClick={() => setAnnualBilling(true)}
              className={`${styles.billingBtn} ${annualBilling ? styles.billingBtnActive : ''}`}
            >
              Annual Billing <span className={styles.saveTag}>(Save up to 58%)</span>
            </button>
          </div>

          <div className={styles.priceGrid}>
            <div className={styles.priceCard}>
              <h3 className={styles.planName}>Free Plan</h3>
              <p className={styles.planText}>For open-source projects and solo side-project builders.</p>
              <div className={styles.price}>$0 <span className={styles.priceUnit}>/ platform fee</span></div>
              <p className={styles.priceNote} />
              <a href={`${BACKEND_URL}/api/auth/github`} className={`${styles.btnGhost} ${styles.btnBlock}`}>
                Get Started Free
              </a>
              <ul className={styles.checkList}>
                <Check>Your Provider Configuration — <strong>0% markup</strong></Check>
                <Check>Unlimited Public Repos</Check>
                <Check>50 Private Reviews / month</Check>
                <Check>.aipr.yml Configuration</Check>
                <Check>Standard Queue Speed</Check>
              </ul>
            </div>

            <div className={`${styles.priceCard} ${styles.priceCardFeatured}`}>
              <div className={styles.priceBadge}>BEST VALUE</div>
              <h3 className={styles.planName}>Indie Plan</h3>
              <p className={styles.planText}>For professional solo devs shipping private code every day.</p>
              <div className={styles.price}>
                {annualBilling ? '$10' : '$2'}{' '}
                <span className={styles.priceUnit}>{annualBilling ? '/ year' : '/ month'}</span>
              </div>
              {annualBilling ? (
                <p className={styles.priceNote}><strong>Just $0.83/mo — you save $14 a year</strong></p>
              ) : (
                <p className={styles.priceNote}>Switch to annual and <strong>save $14 a year</strong></p>
              )}
              <UpgradeButton
                tier="INDIE"
                billingCycle={annualBilling ? 'yearly' : 'monthly'}
                className={`${styles.btnPrimary} ${styles.btnBlock}`}
              >
                Subscribe Now <ArrowRight size={14} />
              </UpgradeButton>
              <ul className={styles.checkList}>
                <Check>Your Provider Configuration — <strong>0% markup, always</strong></Check>
                <Check><strong>Unlimited</strong> Private Reviews</Check>
                <Check>Unlimited Public Reviews</Check>
                <Check>Priority Review Queue</Check>
                <Check>Switch Providers in the Vault</Check>
                <Check>Email &amp; GitHub Support</Check>
              </ul>
            </div>

            <div className={styles.priceCard}>
              <h3 className={styles.planName}>Team Plan</h3>
              <p className={styles.planText}>For engineering teams and growing SaaS companies.</p>
              <div className={styles.price}>
                {annualBilling ? '$50' : '$5'}{' '}
                <span className={styles.priceUnit}>/ user{annualBilling ? ' / year' : ' / mo'}</span>
              </div>
              <p className={styles.priceNote} />
              <UpgradeButton
                tier="TEAM"
                billingCycle={annualBilling ? 'yearly' : 'monthly'}
                className={`${styles.btnGhost} ${styles.btnBlock}`}
              >
                Upgrade Team <ArrowRight size={14} />
              </UpgradeButton>
              <ul className={styles.checkList}>
                <Check>Everything in Indie Plan</Check>
                <Check>GitHub App Repository Access</Check>
                <Check>Review History and Finding Feedback</Check>
                <Check>Per-User Provider Configuration</Check>
                <Check>Repository Rules &amp; Severity Settings</Check>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <FaqAccordion />

      <section className={styles.section} style={{ paddingTop: 0 }}>
        <div className={styles.sectionInner}>
          <div className={styles.cta}>
            <span className={styles.label}>Configure your first review</span>
            <h2 className={styles.title}>Ready to add AI feedback to your GitHub workflow?</h2>
            <p className={styles.subtitle} style={{ color: 'rgba(255,255,255,0.7)' }}>
              Connect your GitHub repository, save your provider configuration, and verify the resulting review findings. Cloud AI usage is billed separately.
            </p>
            <div className={styles.heroButtons} style={{ justifyContent: 'center' }}>
              <a href={GITHUB_APP_INSTALL_URL} target="_blank" rel="noopener noreferrer" className={styles.btnPrimary}>
                <GitBranch size={18} /> Install GitHub App
              </a>
              <Link href="/pricing" className={styles.btnGhost}>View All Plans</Link>
            </div>
          </div>
        </div>
      </section>

      <Footer dark />
    </div>
  );
}
