import { FileText } from 'lucide-react';
import { PublicPageShell } from '../../components/PublicPageShell';
import { BRAND_NAME } from '../../config/brand';

export const metadata = {
  // Bare page name: the root layout's title template appends the brand.
  title: 'Terms of Service',
  description: `Terms and conditions governing the use of ${BRAND_NAME} and its GitHub App.`,
};

export default function TermsPage() {
  return (
    <PublicPageShell>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', color: 'var(--accent)', marginBottom: '1rem' }}>
          <FileText size={18} />
          <span className="section-label" style={{ color: 'var(--accent)' }}>Terms & Conditions</span>
        </div>

        <h1 className="public-page-title">Terms of Service</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', marginBottom: '2.5rem' }}>
          Last updated: November 8, 2026 • Effective immediately
        </p>

        <div className="legal-prose">
          <h2>1. Agreement to Terms</h2>
          <p>
            By installing the PullPilot GitHub App or using the website, you agree to be bound by these Terms of Service. If you do not agree with any part of these terms, you must uninstall the GitHub App and discontinue use of the service.
          </p>

          <h2>2. Software Licensing (GNU AGPL-3.0)</h2>
          <p>
            The underlying code and application of PullPilot is licensed under the <strong>GNU Affero General Public License v3.0 (AGPL-3.0)</strong>. You are free to inspect, modify, and host your own instance of the application provided you comply with all AGPL-3.0 provisions.
          </p>

          <h2>3. Free Tier & Subscription Billing</h2>
          <p>
            PullPilot offers both free and paid tiers:
          </p>
          <ul>
            <li><strong>Free Tier:</strong> Includes unlimited reviews on public and private repositories, with no limit on the number of connected private repositories. You provide your own AI provider key and pay any provider charges directly.</li>
            <li><strong>Paid Plans (Indie / Team):</strong> Subscriptions are purchased and billed securely through <strong>Polar</strong>, which acts as the merchant of record for all billing, tax collection, and recurring invoicing.</li>
            <li><strong>Cancellation:</strong> You may cancel or downgrade your subscription at any time from the billing page. Cancellations take effect at the end of the current billing cycle.</li>
          </ul>

          <h2>4. Acceptable Use Policy</h2>
          <p>You agree not to use the service to:</p>
          <ul>
            <li>Violate any local, national, or international laws or regulations.</li>
            <li>Attempt to reverse-engineer, exploit, or overwhelm the review queue infrastructure.</li>
            <li>Submit malicious code payloads designed to compromise backend review workers.</li>
          </ul>

          <h2>5. Limitation of Liability</h2>
          <p>
            PullPilot provides automated code review suggestions for informational purposes. While we strive for high accuracy, automated suggestions do not constitute a guarantee against security vulnerabilities or software bugs. You remain solely responsible for validating and testing code prior to production deployment.
          </p>
        </div>
    </PublicPageShell>
  );
}
