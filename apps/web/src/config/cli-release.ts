/** Verified public npm release used by the copy-and-paste installation flow. */
export const CLI_NPM_RELEASE = {
  name: 'pullpilot',
  version: '1.1.1',
  packageUrl: 'https://www.npmjs.com/package/pullpilot',
  installCommand: 'npm install -g pullpilot',
  powershellInstallCommand: 'npm.cmd install -g pullpilot',
} as const;
