export function MarqueeShowcase() {
  return <section style={{ maxWidth: 1140, margin: '0 auto', padding: '3rem 1.5rem' }}>
    <h2>Feedback to investigate</h2>
    <p>Illustrative examples, not customer results or measured detection guarantees.</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '1rem' }}>
      {[
        ['Input handling', 'A finding may ask whether a changed input path still enforces the required validation.'],
        ['Concurrency', 'A finding may identify a sequence of overlapping operations that needs a regression test.'],
        ['Error handling', 'A finding may point to a removed failure path and describe which caller contract to check.'],
      ].map(([title, text]) => <article key={title} className="glass-card" style={{ padding: '1rem' }}><h3>{title}</h3><p>{text}</p></article>)}
    </div>
  </section>;
}
