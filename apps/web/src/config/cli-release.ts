/** Verified public npm release used by the copy-and-paste installation flow. */
export const CLI_NPM_RELEASE = {
  name: 'pullpilot',
  version: '1.3.0',
  agentSkillsAvailable: true,
  packageUrl: 'https://www.npmjs.com/package/pullpilot',
  installCommand: 'npm install -g pullpilot',
  powershellInstallCommand: 'npm.cmd install -g pullpilot',
} as const;

/** Checked release archive, identical to the verified npm tarball. */
export const CLI_ARCHIVE_RELEASE = {
  version: '1.3.0',
  sourceCommit: 'e4e7cae771d9d7b9697fbd18483e5fe1813b11b7',
  sourceRepository: 'https://gitlab.com/muhammadshehzaib/pull_pilot.git',
  archiveUrl: '/downloads/pullpilot/pullpilot-1.3.0.tgz',
  checksumUrl: '/downloads/pullpilot/SHA256SUMS',
  installCommand: 'npm install -g ./pullpilot-1.3.0.tgz',
  powershellInstallCommand: 'npm.cmd install -g ./pullpilot-1.3.0.tgz',
} as const;
