import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocalReviewPage from './page';
import { CLI_NPM_RELEASE, CLI_RELEASE } from '../../config/cli-release';

describe('local review installation', () => {
  it('copies registry installation commands for each platform and keeps the older archive separate', async () => {
    const user = userEvent.setup();
    render(<LocalReviewPage />);
    const section = screen.getByRole('region', { name: '1. Install the local CLI' });
    expect(within(section).getByRole('link', { name: `Pull Pilot v${CLI_NPM_RELEASE.version} on npm` })).toHaveAttribute('href', CLI_NPM_RELEASE.packageUrl);
    await user.click(within(section).getByRole('button', { name: 'Copy Windows PowerShell installation commands' }));
    expect(await navigator.clipboard.readText()).toBe('npm.cmd install -g pullpilot\npullpilot.cmd --version');
    await user.click(within(section).getByRole('button', { name: 'Copy macOS or Linux installation commands' }));
    expect(await navigator.clipboard.readText()).toBe('npm install -g pullpilot\npullpilot --version');
    const alternative = within(section).getByText(`Alternative: download the v${CLI_RELEASE.version} archive`);
    await user.click(alternative);
    expect(within(section).getByRole('link', { name: `Download CLI v${CLI_RELEASE.version} (.tgz)` })).toHaveAttribute('href', CLI_RELEASE.downloadUrl);
  });
});
