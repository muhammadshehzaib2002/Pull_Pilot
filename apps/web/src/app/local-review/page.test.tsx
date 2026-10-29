import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocalReviewPage from './page';

describe('local review installation', () => {
  it('copies registry installation commands for each platform without manual downloads', async () => {
    const user = userEvent.setup();
    const { container } = render(<LocalReviewPage />);
    const section = screen.getByRole('region', { name: '1. Install the local CLI' });
    await user.click(within(section).getByRole('button', { name: 'Copy Windows PowerShell installation commands' }));
    expect(await navigator.clipboard.readText()).toBe('npm.cmd install -g pullpilot\npullpilot.cmd --version');
    await user.click(within(section).getByRole('button', { name: 'Copy macOS or Linux installation commands' }));
    expect(await navigator.clipboard.readText()).toBe('npm install -g pullpilot\npullpilot --version');
    expect(container.querySelector('a[href*="/downloads/"], a[href$=".tgz"]')).toBeNull();
    expect(section.textContent).not.toMatch(/SHA256SUMS|\.tgz|build from source|download/i);
    expect(screen.queryByRole('link', { name: /Back to Pull Pilot/ })).not.toBeInTheDocument();
  });

  it('installs the agent skills and asks with a short request, keeping the long prompt as a fallback', async () => {
    const user = userEvent.setup();
    render(<LocalReviewPage />);
    const setup = screen.getByRole('region', { name: '2. Add Pull Pilot to your project' });
    await user.click(within(setup).getByRole('button', { name: 'Copy Add Pull Pilot to your project (PowerShell)' }));
    expect(await navigator.clipboard.readText()).toBe('pullpilot.cmd agents install all');
    await user.click(within(setup).getByRole('button', { name: 'Copy Add Pull Pilot to your project (macOS or Linux)' }));
    expect(await navigator.clipboard.readText()).toBe('pullpilot agents install all');

    const table = within(setup).getByRole('table', { name: 'Supported coding assistants' });
    for (const [assistant, folder] of [['Claude Code', '.claude/skills'], ['GitHub Copilot CLI', '.agents/skills'], ['Gemini CLI', '.agents/skills'],
      ['Windsurf', '.agents/skills'], ['Cline', '.cline/skills'], ['Cursor', '.cursor/rules/pullpilot.mdc']]) {
      expect(within(table).getByRole('row', { name: new RegExp(`^${assistant} ${folder.replace(/\./g, '\\.')}$`) })).toBeInTheDocument();
    }
    expect(screen.getByText(/^Works with Claude Code, Codex, GitHub Copilot CLI, Gemini CLI, Windsurf, Cline and Cursor\.$/)).toBeInTheDocument();

    const ask = screen.getByRole('region', { name: '3. Ask your assistant to review' });
    await user.click(within(ask).getByRole('button', { name: 'Copy Review request' }));
    expect(await navigator.clipboard.readText()).toBe('Review my changes with Pull Pilot');
    // The old paste-in prompt only appears inside the closed "older CLI" fallback.
    expect(within(ask).getByRole('button', { name: 'Copy Delegated review prompt' }).closest('details')).not.toHaveAttribute('open');

    const audit = screen.getByRole('region', { name: 'Audit the whole project, including unchanged files' });
    await user.click(within(audit).getByRole('button', { name: 'Copy Audit request' }));
    expect(await navigator.clipboard.readText()).toBe('Audit this project with Pull Pilot');
    expect(within(audit).getByRole('button', { name: 'Copy Full-project audit prompt' }).closest('details')).not.toBeNull();
  });
});
