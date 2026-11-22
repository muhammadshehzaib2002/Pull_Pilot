/**
 * Public description of the linters and SAST tools the hosted review runs.
 * Keep in step with apps/backend/src/services/linters/registry.ts (42 tools: 13 security, 29 quality).
 */
export const SECURITY_LINTERS = [
  'Gitleaks', 'TruffleHog', 'detect-secrets', 'Bandit', 'Gosec', 'njsscan', 'Checkov',
  'Trivy (config)', 'KICS', 'zizmor', 'Flawfinder', 'Psalm (taint)', 'kube-linter',
] as const;

export const QUALITY_LINTERS = [
  'ESLint', 'Biome', 'Oxlint', 'Stylelint', 'HTMLHint', 'Ruff', 'Pylint', 'mypy', 'revive',
  'RuboCop', 'PHPStan', 'PHP_CodeSniffer', 'PMD', 'Checkstyle', 'ktlint', 'detekt', 'Cppcheck',
  'ShellCheck', 'Hadolint', 'actionlint', 'yamllint', 'markdownlint', 'SQLFluff', 'Squawk',
  'Buf', 'Prisma validate', 'TFLint', 'cfn-lint', 'typos',
] as const;

export const LINTER_COUNT = SECURITY_LINTERS.length + QUALITY_LINTERS.length;
