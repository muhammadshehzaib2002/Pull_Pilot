type PossibleFinding = { filePath: string; lineNumber: number; priority: string; agentType: string; issue: string; uncertainty?: string };

/** Findings the second check could not confirm or rule out; never posted inline or counted in risk. */
export function WorthALookCard({ findings }: { findings?: unknown }) {
  const items = Array.isArray(findings) ? (findings as PossibleFinding[]).filter(item => item && typeof item.issue === 'string') : [];
  if (!items.length) return null;
  return (
    <div className="glass-card" style={{ padding: '0.9rem 1rem', borderLeft: '3px solid var(--warning, #d29922)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
        <strong style={{ fontSize: '0.88rem' }}>Worth a look</strong>
        <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          {items.length} suspected issue{items.length === 1 ? '' : 's'} the code could not confirm or rule out. Not posted on the pull request.
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        {items.map((item, i) => (
          <div key={`${item.filePath}:${item.lineNumber}:${i}`} style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: '0.82rem' }}>
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <span className="badge">{item.priority}?</span>
              <code>{`${item.filePath}:${item.lineNumber}`}</code>
              <span style={{ color: 'var(--text-secondary)' }}>{item.agentType}</span>
            </div>
            <span>{item.issue}</span>
            {item.uncertainty && <span style={{ color: 'var(--text-secondary)' }}>Why unconfirmed: {item.uncertainty}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
