export function UseCasesSection() {
  return <section id="use-cases" style={{ scrollMarginTop: '6rem', maxWidth: 1140, margin: '0 auto', padding: '4rem 1.5rem' }}>
    <h2>Set up your review workflow</h2>
    <ol>
      <li>Sign in with GitHub and grant the GitHub App access to the repositories you want reviewed.</li>
      <li>Save your cloud provider API key, or select an operator-configured Ollama server in the API Key Vault.</li>
      <li>Optionally add .aipr.yml rules and exclusions to your repository.</li>
      <li>Open or update a pull request, then verify the findings in GitHub or review history.</li>
    </ol>
    <p>Setup is required. The service does not guarantee a review duration, bug-free code or a particular improvement in delivery speed.</p>
  </section>;
}
