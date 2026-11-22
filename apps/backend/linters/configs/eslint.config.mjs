// Pull Pilot bundled ESLint flat config. Trusted: shipped in the linter-runner
// image next to the plugins it imports (/opt/pullpilot-linters/node_modules).
// Repository eslint configs are never loaded (`--config` disables lookup and
// they are never copied into the scan directory).
import js from '@eslint/js';
import security from 'eslint-plugin-security';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default [
  { files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  security.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      // Without the project's types and imports these are mostly noise.
      'no-undef': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      'no-unused-vars': 'off',
      // The object-injection heuristic flags almost every obj[key] access.
      'security/detect-object-injection': 'off',
    },
  },
];
