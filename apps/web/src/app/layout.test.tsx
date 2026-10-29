import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/font/google', () => ({ Inter: () => ({ variable: 'inter' }), JetBrains_Mono: () => ({ variable: 'mono' }) }));
import RootLayout, { metadata } from './layout';

describe('public metadata', () => {
  it('publishes supported integrations and setup requirements without unsupported models or patch promises', () => {
    const html = renderToStaticMarkup(<RootLayout>{null}</RootLayout>);
    const claims = JSON.stringify(metadata) + html;
    // GitLab hosts the source (gitlab.com link), but reviews are GitHub-only, so no GitLab claim.
    expect(claims).not.toMatch(/Claude 5|ChatGPT 5\.6|Gemini 3\.0|DeepSeek R2|GitLab(?!\.com\/)|mergeable patches|1-click/i);
    expect(claims).toContain('hosted reviews require a cloud API key or configured Ollama server');
    expect(claims).toContain('Local delegated review with Claude Code or Codex');
    expect(claims).toContain('DeepSeek and Ollama');
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1];
    const app = JSON.parse(json)['@graph'][0];
    expect(app).not.toHaveProperty('aggregateRating');
    expect(app).not.toHaveProperty('review');
    expect(app.featureList).toContain('GitHub review comments with read-only suggested fixes');
  });
});
