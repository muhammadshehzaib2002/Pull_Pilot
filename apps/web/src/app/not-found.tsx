import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PublicPageShell } from '../components/PublicPageShell';

export default function NotFound() {
  return <PublicPageShell>
    <p className="workspace-eyebrow">404 / PAGE NOT FOUND</p>
    <h1 className="public-page-title" style={{ marginTop: 16 }}>This page could not be found.</h1>
    <p className="page-header-subtitle" style={{ marginBottom: 24 }}>Check the address or head back to Pull Pilot to continue.</p>
    <Link href="/" className="btn-primary"><ArrowLeft size={15} aria-hidden="true" /> Back to homepage</Link>
  </PublicPageShell>;
}
