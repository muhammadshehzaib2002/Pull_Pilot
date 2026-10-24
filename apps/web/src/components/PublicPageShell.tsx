import type { ReactNode } from 'react';
import { Navbar } from './Navbar';
import { Footer } from './Footer';

export function PublicPageShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className="public-page">
    <Navbar />
    <main className={`legal-container${wide ? ' legal-container-wide' : ''}`}>{children}</main>
    <Footer />
  </div>;
}
