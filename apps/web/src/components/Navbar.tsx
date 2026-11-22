'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, GitBranch, Menu, X, Terminal } from 'lucide-react';
import { BACKEND_URL } from '../utils/constants';
import { BRAND_NAME, SOURCE_REPO_URL } from '../config/brand';
import { BrandLogo } from './BrandLogo';
import styles from './landing.module.css';

interface NavbarProps {
  user?: { username: string; avatarUrl?: string | null } | null;
}

const LINKS = [
  { href: '/#review-tools', label: 'What it does' },
  { href: '/#why-pullpilot', label: 'Features' },
  { href: '/#demo', label: 'Example' },
  { href: '/#use-cases', label: 'Setup' },
  { href: '/local-review', label: 'Local review' },
  { href: '/#faq', label: 'FAQ' },
];

export function Navbar({ user }: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileMenuOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mobileMenuOpen]);

  return (
    <>
      <a href="#main-content" className={styles.skipLink}>Skip to content</a>
      <header className={styles.nav}>
        <nav className={styles.navInner} aria-label="Primary navigation">
          <Link href="/" className={styles.navBrand}>
            <BrandLogo size={32} />
            <span translate="no">{BRAND_NAME}</span>
          </Link>

          <div className={styles.navLinks}>
            {LINKS.map(link =>
              link.href.startsWith('/') ? (
                <Link key={link.href} href={link.href} className={styles.navLink}>{link.label}</Link>
              ) : (
                <a key={link.href} href={link.href} className={styles.navLink}>{link.label}</a>
              ),
            )}
          </div>

          <div className={styles.navActions}>
            <a href={SOURCE_REPO_URL} target="_blank" rel="noreferrer" className={styles.navIcon} aria-label="Source on GitLab">
              <GitBranch size={22} aria-hidden="true" />
            </a>
            {user ? (
              <Link href="/dashboard" className={styles.navCta}>
                Dashboard <ChevronRight size={15} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <a href={`${BACKEND_URL}/api/auth/github`} className={`${styles.navLink} ${styles.hideOnSmall}`}>
                  Sign in
                </a>
                <Link href="/local-review#install-cli" className={styles.navCta}>
                  <Terminal size={15} aria-hidden="true" />
                  <span>Install CLI</span>
                </Link>
              </>
            )}
            <button
              ref={toggleRef}
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className={styles.navToggle}
              aria-label="Toggle Navigation Menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="public-navigation-menu"
            >
              {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </nav>
      </header>

      {mobileMenuOpen && (
        <div className={styles.drawer}>
          <button type="button" className={styles.drawerBackdrop} aria-label="Close navigation" tabIndex={-1} onClick={() => { setMobileMenuOpen(false); toggleRef.current?.focus(); }} />
          <nav id="public-navigation-menu" className={styles.drawerPanel} aria-label="Mobile navigation">
            <Link href="/local-review#install-cli" onClick={() => setMobileMenuOpen(false)} className={styles.drawerLink}>Install Pull Pilot CLI</Link>
            {LINKS.map(link => (
              <a key={link.href} href={link.href} onClick={() => setMobileMenuOpen(false)} className={styles.drawerLink}>
                {link.label}
              </a>
            ))}
            {!user && (
              <a href={`${BACKEND_URL}/api/auth/github`} className={styles.drawerLink}>Sign in</a>
            )}
          </nav>
        </div>
      )}
    </>
  );
}
