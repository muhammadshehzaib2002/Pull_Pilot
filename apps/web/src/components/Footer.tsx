import Link from 'next/link';
import { BRAND_NAME, GITHUB_REPO_URL } from '../config/brand';
import { AI_PROVIDERS } from '../config/ai-providers';
import { BrandLogo } from './BrandLogo';
import styles from './landing.module.css';

/** `dark` is the landing-page look; other pages keep the light footer. */
export function Footer({ dark = false }: { dark?: boolean }) {
  if (dark) {
    return <footer className={styles.footer}>
      <div className={styles.footerInner}>
        <Link href="/" className={styles.footerBrand}><BrandLogo size={18} mono /><span>{BRAND_NAME}</span></Link>
        <span className={styles.footerCopy}>© {new Date().getFullYear()} {BRAND_NAME}. Open source under AGPL-3.0.</span>
        <nav aria-label="Footer" className={styles.footerLinks}>
          <Link href="/dashboard">Dashboard</Link><Link href="/local-review">Local review</Link><Link href="/support">Support</Link>
          <Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={GITHUB_REPO_URL}>GitHub</a>
        </nav>
      </div>
    </footer>;
  }

  return <footer style={{ borderTop: '1px solid #e2e8f0', padding: '3rem 1.5rem', background: '#f8fafc' }}>
    <div style={{ maxWidth: 1140, margin: '0 auto', display: 'flex', gap: '3rem', flexWrap: 'wrap' }}>
      <div><strong>{BRAND_NAME}</strong><p>Review on GitHub or locally with Claude Code or Codex.</p></div>
      <nav aria-label="Product"><h3>Product</h3><ul>
        <li><Link href="/dashboard">Dashboard</Link></li><li><Link href="/vault">API Key Vault</Link></li>
        <li><Link href="/local-review">Local review with Claude Code or Codex</Link></li>
        <li><Link href="/support">Support</Link></li>
      </ul></nav>
      <nav aria-label="Providers"><h3>Provider integrations</h3><ul>
        {AI_PROVIDERS.map(provider => <li key={provider.value}><Link href="/vault">{provider.label}</Link></li>)}
      </ul></nav>
      <nav aria-label="Resources"><h3>Resources</h3><ul>
        <li><a href={GITHUB_REPO_URL}>Source and self-hosting guide</a></li>
        <li><Link href="/privacy">Privacy and code handling</Link></li><li><Link href="/terms">Terms</Link></li>
      </ul></nav>
    </div>
  </footer>;
}
