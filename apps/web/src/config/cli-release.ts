/** Verified public npm release used by the copy-and-paste installation flow. */
export const CLI_NPM_RELEASE = {
  name: 'pullpilot',
  version: '1.1.1',
  agentSkillsAvailable: false,
  packageUrl: 'https://www.npmjs.com/package/pullpilot',
  installCommand: 'npm install -g pullpilot',
  powershellInstallCommand: 'npm.cmd install -g pullpilot',
} as const;

/** Checked release archive, also usable before its npm publication. */
export const CLI_ARCHIVE_RELEASE = {
  version: '1.2.0',
  sourceCommit: '5aac5cdc5d4ddc92b8adb87367e2bd75cc69e74f',
  sourceRepository: 'https://gitlab.com/muhammadshehzaib/pull_pilot.git',
  archiveUrl: '/downloads/pullpilot/pullpilot-1.2.0.tgz',
  checksumUrl: '/downloads/pullpilot/SHA256SUMS',
  installCommand: 'npm install -g ./pullpilot-1.2.0.tgz',
  powershellInstallCommand: 'npm.cmd install -g ./pullpilot-1.2.0.tgz',
} as const;
