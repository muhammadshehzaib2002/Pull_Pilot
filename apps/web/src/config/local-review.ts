import { CLI_ARCHIVE_RELEASE } from './cli-release';

/** Shared setup instructions for the homepage and local review guide. */
export const LOCAL_REVIEW = {
  minimumAgentVersion: '1.2.0',
  agentInstallCommand: 'pullpilot agents install all',
  powershellAgentInstallCommand: 'pullpilot.cmd agents install all',
  reviewRequest: 'Review my changes with Pull Pilot',
  auditRequest: 'Audit this project with Pull Pilot',
  sourceBuildCommand: `git clone ${CLI_ARCHIVE_RELEASE.sourceRepository} pull-pilot\ncd pull-pilot\ngit checkout ${CLI_ARCHIVE_RELEASE.sourceCommit}\nnpm ci --ignore-scripts\nnpm run cli:pack\nnpm install -g ./dist/releases/pullpilot-${CLI_ARCHIVE_RELEASE.version}.tgz\npullpilot --version`,
} as const;
