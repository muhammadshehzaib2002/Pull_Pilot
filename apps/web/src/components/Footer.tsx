import Link from 'next/link';
import { BRAND_NAME, GITHUB_REPO_URL } from '../config/brand';
import { AI_PROVIDERS } from '../config/ai-providers';
import styles from './landing.module.css';

/** `dark` is the landing-page look; other pages keep the light footer. */
export function Footer({ dark = false }: { dark?: boolean }) {
  const columns = <>
    <nav aria-label="Product" className={dark ? styles.footerCol : undefined}><h3>Product</h3><ul>
      <li><Link href="/dashboard">Dashboard</Link></li><li><Link href="/vault">API Key Vault</Link></li>
      <li><Link href="/pricing">Pricing</Link></li><li><Link href="/support">Support</Link></li>
    </ul></nav>
    <nav aria-label="Providers" className={dark ? styles.footerCol : undefined}><h3>Provider integrations</h3><ul>
      {AI_PROVIDERS.map(provider => <li key={provider.value}><Link href="/vault">{provider.label}</Link></li>)}
    </ul></nav>
    <nav aria-label="Resources" className={dark ? styles.footerCol : undefined}><h3>Resources</h3><ul>
      <li><a href={GITHUB_REPO_URL}>Source and self-hosting guide</a></li>
      <li><Link href="/privacy">Privacy and code handling</Link></li><li><Link href="/terms">Terms</Link></li>
    </ul></nav>
  </>;

  if (dark) {
    return <footer className={styles.footer}>
      <div className={styles.footerInner}>
        <div className={styles.footerBrand}><strong>{BRAND_NAME}</strong><p>AI-assisted GitHub review. Configure a provider and verify its findings.</p></div>
        {columns}
      </div>
    </footer>;
  }

  return <footer style={{ borderTop: '1px solid #e2e8f0', padding: '3rem 1.5rem', background: '#f8fafc' }}>
    <div style={{ maxWidth: 1140, margin: '0 auto', display: 'flex', gap: '3rem', flexWrap: 'wrap' }}>
      <div><strong>{BRAND_NAME}</strong><p>AI-assisted GitHub review. Configure a provider and verify its findings.</p></div>
      {columns}
    </div>
  </footer>;
}
