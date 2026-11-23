import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocalReviewPage from './page';
import { CLI_ARCHIVE_RELEASE, CLI_NPM_RELEASE } from '../../config/cli-release';

describe('local review installation', () => {
  it('copies registry commands and offers the compatible archive and source build', async () => {
    const user = userEvent.setup();
    const { container } = render(<LocalReviewPage />);
    const section = screen.getByRole('region', { name: '1. Install the local CLI' });
    if (!CLI_NPM_RELEASE.agentSkillsAvailable) await user.click(within(section).getByText(`Install npm release ${CLI_NPM_RELEASE.version}`));
    await user.click(within(section).getByRole('button', { name: 'Copy Install Pull Pilot' }));
    expect(await navigator.clipboard.readText()).toBe('npm install -g pullpilot');
    await user.click(within(section).getByRole('button', { name: 'Copy Windows PowerShell installation commands' }));
    expect(await navigator.clipboard.readText()).toBe('npm.cmd install -g pullpilot\npullpilot.cmd --version');
    expect(within(section).getByRole('link', { name: `Download CLI ${CLI_ARCHIVE_RELEASE.version} archive` })).toHaveAttribute('href', CLI_ARCHIVE_RELEASE.archiveUrl);
    await user.click(within(section).getByRole('button', { name: 'Copy Install downloaded archive' }));
    expect(await navigator.clipboard.readText()).toBe(`${CLI_ARCHIVE_RELEASE.installCommand}\npullpilot --version`);
    expect(container.querySelector('#build-from-source')).toBeInTheDocument();
    if (!CLI_NPM_RELEASE.agentSkillsAvailable) expect(section.textContent).toContain('npm currently provides');
    expect(screen.queryByRole('link', { name: /Back to Pull Pilot/ })).not.toBeInTheDocument();
  });

  it('installs the agent skills and asks with a short request, keeping the long prompt as a fallback', async () => {
    const user = userEvent.setup();
    render(<LocalReviewPage />);
    const setup = screen.getByRole('region', { name: '2. Install your agent’s skills' });
    await user.click(within(setup).getByRole('button', { name: 'Copy Install agent skills (PowerShell)' }));
    expect(await navigator.clipboard.readText()).toBe('pullpilot.cmd agents install all');
    await user.click(within(setup).getByRole('button', { name: 'Copy Install agent skills' }));
    expect(await navigator.clipboard.readText()).toBe('pullpilot agents install all');

    await user.click(within(setup).getByText('Where does my agent find Pull Pilot?'));
    const table = within(setup).getByRole('table', { name: 'Supported coding assistants' });
    for (const [assistant, folder] of [['Claude Code', '.claude/skills'], ['GitHub Copilot CLI', '.agents/skills'], ['Gemini CLI', '.agents/skills'],
      ['Windsurf', '.agents/skills'], ['Cline', '.cline/skills'], ['Cursor', '.cursor/rules/pullpilot.mdc']]) {
      expect(within(table).getByRole('row', { name: new RegExp(`^${assistant} ${folder.replace(/\./g, '\\.')}$`) })).toBeInTheDocument();
    }
    expect(screen.getByText(/^Works with Claude Code, Codex, GitHub Copilot CLI, Gemini CLI, Windsurf, Cline and Cursor\.$/)).toBeInTheDocument();

    const ask = screen.getByRole('region', { name: '3. Ask your assistant to review' });
    await user.click(within(ask).getByRole('button', { name: 'Copy Review request' }));
    expect(await navigator.clipboard.readText()).toBe('Review my changes with Pull Pilot');
    // The old paste-in prompt only appears inside the closed manual fallback.
    expect(within(ask).getByRole('button', { name: 'Copy Delegated review prompt' }).closest('details')).not.toHaveAttribute('open');

    const audit = screen.getByRole('region', { name: 'Audit the whole project, including unchanged files' });
    await user.click(within(audit).getByRole('button', { name: 'Copy Audit request' }));
    expect(await navigator.clipboard.readText()).toBe('Audit this project with Pull Pilot');
    expect(within(audit).getByRole('button', { name: 'Copy Full-project audit prompt' }).closest('details')).not.toBeNull();
  });
});
