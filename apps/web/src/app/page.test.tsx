import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
vi.mock('../lib/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
import HomePage from './page';
import { AI_PROVIDERS } from '../config/ai-providers';
import { CLI_NPM_RELEASE, CLI_RELEASE } from '../config/cli-release';

describe('public product claims', () => {
  it('shows supported providers and required setup without fabricated endorsements or guarantees', () => {
    const { container } = render(<HomePage />);
    expect(screen.getByRole('heading', { name: 'What Pull Pilot supports' })).toBeInTheDocument();
    expect(screen.getAllByText('DeepSeek').length).toBeGreaterThan(0);
    expect(screen.getByText('Ollama (operator-configured server)')).toBeInTheDocument();
    expect(screen.getByText(/Cloud providers require your own API key/)).toBeInTheDocument();
    expect(screen.getByText(/Setup is required/)).toBeInTheDocument();
    expect(screen.getByText(/Illustrative example · no AI request/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/12,000|4\.98|Claude 5|ChatGPT 5\.6|DeepSeek R2|Gemini 3\.0|GitLab|0 configuration|Configuration Required|10x faster|3x faster|78%|99\.4%|testimonials|seat pooling/i);
    expect(screen.getByRole('link', { name: 'Configure your provider' })).toHaveAttribute('href', '/vault');
    expect(container.querySelector('a[href="/pricing"], #pricing')).toBeNull();
    expect(container.textContent).not.toMatch(/\$\d|Subscribe Now|View All Plans/);
  });
  it('shows product facts in the highlights instead of usage numbers', () => {
    render(<HomePage />);
    const highlights = screen.getByRole('region', { name: 'Highlights' });
    expect(highlights.textContent).toContain(`${AI_PROVIDERS.length}AI providers`);
    expect(highlights.textContent).not.toMatch(/users|downloads|tasks|\d+K\+|\d+M\+/i);
  });
  it('offers a hosted review path and a public local setup path', () => {
    const { container } = render(<HomePage />);
    expect(screen.getByRole('link', { name: 'Review GitHub pull requests' })).toHaveAttribute('href', '#github-setup');
    expect(container.querySelector('#github-setup')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Review locally with Claude Code or Codex/ })).toHaveAttribute('href', '/local-review');
    expect(screen.getByRole('heading', { name: 'Catch issues before you push' })).toBeInTheDocument();
    const installs = screen.getAllByRole('link', { name: 'Install Pull Pilot CLI' });
    expect(installs.length).toBeGreaterThan(1);
    for (const link of installs) expect(link).toHaveAttribute('href', '/local-review#install-cli');
    expect(screen.getByRole('link', { name: 'View Pull Pilot on npm' })).toHaveAttribute('href', CLI_NPM_RELEASE.packageUrl);
    expect(screen.getByText(`${CLI_NPM_RELEASE.installCommand} pullpilot --version`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Alternative: download archive/ })).toHaveAttribute('href', CLI_RELEASE.downloadUrl);
    expect(screen.getAllByRole('link', { name: 'Set up local review' }).length).toBeGreaterThan(0);
    expect(screen.getByText(/Local reviews do not include hosted repository context discovery/)).toBeInTheDocument();
  });
  it('explains the cloud-key versus local-server requirement in the FAQ', async () => {
    const user = userEvent.setup(); render(<HomePage />);
    await user.click(screen.getByRole('button', { name: /Do I need my own AI API key/ }));
    expect(await screen.findByText(/Local Ollama needs no key, but the deployment operator must configure/)).toBeInTheDocument();
    expect(screen.getByText(/needs no separate Pull Pilot provider API key; your agent still needs its normal access/)).toBeInTheDocument();
  });
});
