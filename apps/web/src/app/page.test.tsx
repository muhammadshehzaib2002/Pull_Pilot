import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
vi.mock('../lib/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
import HomePage from './page';
import { AI_PROVIDERS } from '../config/ai-providers';
import { CLI_ARCHIVE_RELEASE, CLI_NPM_RELEASE } from '../config/cli-release';
import { LOCAL_REVIEW } from '../config/local-review';

describe('public product claims', () => {
  it('names the providers and the required setup without fabricated endorsements or guarantees', () => {
    const { container } = render(<HomePage />);
    const github = within(container.querySelector<HTMLElement>('#github-setup')!);
    for (const provider of AI_PROVIDERS) expect(github.getByText(new RegExp(provider.label))).toBeInTheDocument();
    expect(github.getByText(/Bring your own key/)).toBeInTheDocument();
    expect(screen.getByText(/Each needs a short setup/)).toBeInTheDocument();
    expect(screen.getByText(/Illustrative example · no AI request/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/12,000|4\.98|Claude 5|ChatGPT 5\.6|DeepSeek R2|Gemini 3\.0|GitLab|0 configuration|Configuration Required|10x faster|3x faster|78%|99\.4%|testimonials|seat pooling/i);
    expect(container.querySelector('a[href="/pricing"], #pricing')).toBeNull();
    expect(container.textContent).not.toMatch(/\$\d|Subscribe Now|View All Plans/);
  });
  it('shows product facts in the highlights instead of usage numbers', () => {
    render(<HomePage />);
    const highlights = screen.getByRole('region', { name: 'Highlights' });
    expect(highlights.textContent).toContain(`${AI_PROVIDERS.length}AI providers`);
    expect(highlights.textContent).toContain('42Linters & scanners');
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
    expect(screen.getByRole('link', { name: 'Install Pull Pilot CLI' })).toHaveAttribute('href', '/local-review#install-cli');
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
    expect(quickStart.getByText(/no extra API key/)).toBeInTheDocument();
    expect(screen.getByText(/^Local reviews don’t post to GitHub or use dashboard rules/)).toBeVisible();
  });
  it('explains what runs on every pull request in one line each, with illustrations labelled as such', () => {
    const { container } = render(<HomePage />);
    const section = container.querySelector<HTMLElement>('#review-tools')!;
    expect(within(section).getByRole('heading', { name: 'What Pull Pilot does' })).toBeInTheDocument();
    for (const name of ['Reads your code, not just the diff', 'Answers questions in the pull request', 'Learns what your team finds useful', '42 linters and security scanners'])
      expect(within(section).getByRole('heading', { name })).toBeInTheDocument();
    expect(section.textContent).toMatch(/Switch any of it off in \.aipr\.yml/);
    expect(within(section).getAllByText('Illustration · not a real pull request')).toHaveLength(3);
    const tools = within(section).getByRole('list', { name: '13 security and 29 code quality tools, including' });
    expect(within(tools).getByText('+30 more')).toBeInTheDocument();
    expect(section.textContent).toMatch(/Security findings are never hidden/);
    expect(section.textContent).not.toMatch(/GitLab|guarantee|100%|\d+x (faster|better)/i);
    expect(screen.getAllByRole('link', { name: 'What it does' })[0]).toHaveAttribute('href', '/#review-tools');
  });
  it('stays short: three sections after the introduction and a five-question FAQ that states the limits', () => {
    const { container } = render(<HomePage />);
    // The example review's PR title inside the hero figure is not a page section.
    expect(Array.from(container.querySelectorAll('main h2')).filter(h => !h.closest('figure')).map(h => h.textContent)).toEqual(['What Pull Pilot does', 'Get started', 'Frequently asked questions']);
    expect(container.querySelectorAll('#faq button[aria-expanded]')).toHaveLength(5);
    expect(screen.getByText(/It can miss bugs and flag things that are fine/)).toBeInTheDocument();
  });
  it('keeps closed FAQ answers out of keyboard and screen-reader reach while they animate', async () => {
    const user = userEvent.setup(); const { container } = render(<HomePage />);
    const question = screen.getByRole('button', { name: /Can I ask Pull Pilot about a finding/ });
    const panel = container.querySelector<HTMLElement>(`#${question.getAttribute('aria-controls')}`)!;
    expect(panel).toHaveAttribute('aria-hidden', 'true'); expect(panel.inert).toBe(true);
    await user.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toHaveAttribute('aria-hidden', 'false'); expect(panel.inert).toBe(false);
  });
  it('explains the cloud-key versus local-agent requirement in the FAQ', async () => {
    const user = userEvent.setup(); render(<HomePage />);
    await user.click(screen.getByRole('button', { name: /Do I need my own AI API key/ }));
    expect(await screen.findByText(/a cloud provider key \(stored encrypted\), or an Ollama server set up by your operator/)).toBeInTheDocument();
    expect(screen.getByText(/use the agent’s own access, so no extra key/)).toBeInTheDocument();
  });
});
