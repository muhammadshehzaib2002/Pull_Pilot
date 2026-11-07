import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
vi.mock('../lib/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
import HomePage from './page';
import { AI_PROVIDERS } from '../config/ai-providers';
import { CLI_ARCHIVE_RELEASE, CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';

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
  it('leads with agent installation and a short request while offering hosted review', async () => {
    const user = userEvent.setup();
    const { container } = render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Code review before you push.' })).toBeInTheDocument();
    const example = within(screen.getByRole('figure', { name: 'Example code review' }));
    const code = () => example.getByRole('region', { name: /Example code/ });
    expect(code()).toHaveTextContent('const user = db.user.findUnique');
    await user.click(example.getByRole('button', { name: 'Show suggested change' }));
    expect(code()).toHaveTextContent('const user = await db.user.findUnique');
    await user.click(example.getByRole('button', { name: 'Show original code' }));
    expect(code()).toHaveTextContent('const user = db.user.findUnique');
    await user.click(example.getByRole('button', { name: /webhooks\.ts/ }));
    await user.click(example.getByRole('button', { name: 'Show suggested change' }));
    expect(code()).toHaveTextContent('return res.status(401).end();');
    await user.click(example.getByRole('tab', { name: /Review summary/ }));
    expect(example.getByRole('heading', { name: '2 findings across 2 files' })).toBeInTheDocument();
    await user.click(example.getByRole('button', { name: /Await the query before checking its result/ }));
    expect(code()).toHaveTextContent('const user = db.user.findUnique');
    expect(screen.getByRole('link', { name: 'Set up agent review' })).toHaveAttribute('href', '/local-review#install-cli');
    expect(screen.getByRole('link', { name: 'Review GitHub pull requests' })).toHaveAttribute('href', '#github-setup');
    expect(container.querySelector('#github-setup')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Review locally with your coding assistant/ })).toHaveAttribute('href', '/local-review');
    expect(screen.getByRole('heading', { name: 'Catch issues before you push' })).toBeInTheDocument();
    const installs = screen.getAllByRole('link', { name: 'Install Pull Pilot CLI' });
    expect(installs.length).toBeGreaterThan(1);
    for (const link of installs) expect(['/local-review#install-cli', '#local-review-install']).toContain(link.getAttribute('href'));
    expect(container.querySelector('#local-review-install')).toBeInTheDocument();
    const quickStart = within(container.querySelector<HTMLElement>('#local-review-install')!);
    for (const [label, text] of [
      ['1. Install Pull Pilot', CLI_NPM_RELEASE.agentSkillsAvailable ? CLI_NPM_RELEASE.installCommand : CLI_ARCHIVE_RELEASE.installCommand],
      ['2. Install agent skills', LOCAL_REVIEW.agentInstallCommand],
      ['3. Ask your agent', LOCAL_REVIEW.reviewRequest],
    ]) {
      await user.click(quickStart.getByRole('button', { name: `Copy ${label}` }));
      expect(await navigator.clipboard.readText()).toBe(text);
    }
    expect(container.querySelector('a[href*="/downloads/"], a[href$=".tgz"]')).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Set up local review' }).length).toBeGreaterThan(0);
    expect(screen.getByText(/^Local reviews do not include hosted repository context discovery/)).toBeVisible();
  });
  it('explains the cloud-key versus local-server requirement in the FAQ', async () => {
    const user = userEvent.setup(); render(<HomePage />);
    await user.click(screen.getByRole('button', { name: /Do I need my own AI API key/ }));
    expect(await screen.findByText(/Local Ollama needs no key, but the deployment operator must configure/)).toBeInTheDocument();
    expect(screen.getByText(/needs no separate Pull Pilot provider API key; your agent still needs its normal access/)).toBeInTheDocument();
  });
});
