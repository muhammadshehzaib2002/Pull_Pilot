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
});
