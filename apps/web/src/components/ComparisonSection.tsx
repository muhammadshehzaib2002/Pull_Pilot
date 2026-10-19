export function ComparisonSection() {
  return <section id="compare" style={{ scrollMarginTop: '6rem', maxWidth: 1140, margin: '0 auto', padding: '4rem 1.5rem' }}>
    <h2>Know what a review covers</h2>
    <p>Pull Pilot reviews GitHub changes and supplies findings for a developer to verify. It can miss bugs and report false positives.</p>
    <table style={{ width: '100%', textAlign: 'left', marginTop: '1.5rem' }}>
      <thead><tr><th>Capability</th><th>Current behavior</th></tr></thead>
      <tbody>
        <tr><td>GitHub feedback</td><td>Inline review comments where locations can be verified, with a summary fallback.</td></tr>
        <tr><td>Suggested fixes</td><td>Read-only advice for manual review; no automatic patches or merge protection.</td></tr>
        <tr><td>Tests</td><td>Test-gap suggestions and editable drafts. Execution requires the opt-in owner CI workflow.</td></tr>
        <tr><td>Provider costs</td><td>Cloud usage is billed by your provider. Local Ollama uses your own server resources.</td></tr>
      </tbody>
    </table>
  </section>;
}
