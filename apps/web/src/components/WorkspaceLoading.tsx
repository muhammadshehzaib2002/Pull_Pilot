import { Sidebar } from './Sidebar';

export function WorkspaceLoading() {
  return <div className="dashboard-grid">
    <Sidebar user={null} />
    <main className="main-content" aria-busy="true" aria-label="Loading workspace">
      <div className="skeleton skeleton-title" />
      <p role="status" className="page-header-subtitle">Loading your workspace…</p>
      <div className="glass-card" style={{ marginTop: 32 }}>
        <div className="skeleton skeleton-line-lg" />
        <div className="skeleton skeleton-line-md" style={{ display: 'block', marginTop: 16 }} />
      </div>
    </main>
  </div>;
}
