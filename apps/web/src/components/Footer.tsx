import Link from 'next/link';
import { BRAND_NAME, SOURCE_REPO_URL } from '../config/brand';
import { BrandLogo } from './BrandLogo';
import styles from './landing.module.css';

/** Public pages share the homepage footer. */
export function Footer() {
  return <footer className={styles.footer}>
    <div className={styles.footerInner}>
      <Link href="/" className={styles.footerBrand}><BrandLogo size={18} mono /><span>{BRAND_NAME}</span></Link>
      <span className={styles.footerCopy}>© {new Date().getFullYear()} {BRAND_NAME}. Open source under AGPL-3.0.</span>
      <nav aria-label="Footer" className={styles.footerLinks}>
        <Link href="/dashboard">Dashboard</Link><Link href="/local-review">Local review</Link><Link href="/support">Support</Link>
        <Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={SOURCE_REPO_URL}>Source</a>
      </nav>
    </div>
  </footer>;
}
