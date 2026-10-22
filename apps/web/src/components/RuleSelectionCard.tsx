/** Stored receipts contain identifiers and counts, never prompt text. */
export function RuleSelectionCard({ report }: { report: unknown }) {
  const receipts = Array.isArray(report) ? report.slice(0, 32).filter(value => value && value.version === 1 &&
    ['off', 'shadow', 'on'].includes(value.mode) && Array.isArray(value.files)) : [];
  return <section className="glass-card" aria-label="Review rule selection" style={{ marginTop: '1rem' }}>
    <h3>Review rule selection</h3>
    {!receipts.length ? <p>Rule selection details are unavailable for this review.</p> : <>
      <p>Language packs guide investigation. Selection does not mean a check passed or every defect was found.</p>
      {receipts.map((receipt, index) => <details key={index}>
        <summary>Group {index + 1}: {receipt.mode === 'shadow' ? 'shadow selection; packs were not sent to the model' :
          receipt.mode === 'on' ? 'packs enabled' : 'built-in packs disabled'}</summary>
        <ul>{receipt.files.slice(0, 100).map((file: { path?: unknown; packIds?: unknown; ownerRuleIds?: unknown }, row: number) =>
          typeof file?.path === 'string' && <li key={row}>
            <code>{file.path}</code>: {Array.isArray(file.packIds) && file.packIds.filter(id => typeof id === 'string').join(', ') || 'generic policy'}
            {Array.isArray(file.ownerRuleIds) && file.ownerRuleIds.length > 0 &&
              `; scoped owner rules: ${file.ownerRuleIds.filter(id => typeof id === 'string').join(', ')}`}
          </li>)}</ul>
      </details>)}
    </>}
  </section>;
}
