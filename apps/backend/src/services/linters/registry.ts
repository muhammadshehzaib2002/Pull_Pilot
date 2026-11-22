import type { FileMatcher, LinterTool } from './types';
import * as p from './parsers';

/**
 * The linter / SAST tool registry. See docs/linters.md for the table,
 * versions, licences, the safety model and the rejected tools.
 *
 * Rules every entry follows:
 * - `bin` and `args` are fixed. Placeholders are framework-owned paths only.
 * - Repository configuration is never used. Where a tool would discover one,
 *   the args point at a bundled config ({config}/...) or disable discovery,
 *   and the file name is listed in TOOL_CONFIG_FILES so it is never copied
 *   into any scan directory.
 * - Network features are switched off by flag (verification, update checks,
 *   remote descriptions, module downloads). The hosted runner also has no
 *   network route at all (docker-compose.prod.yml `linters` network).
 * - Nothing that builds, installs or imports project code is allowed.
 */

const JS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'];
const YAML = ['.yml', '.yaml'];
const DOCKERFILE: FileMatcher = {
  basenames: ['Dockerfile', 'Containerfile'],
  paths: [/(^|\/)Dockerfile\.[\w.-]+$/, /\.Dockerfile$/i, /(^|\/)Containerfile\.[\w.-]+$/],
};
const WORKFLOWS = [/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/, /(^|\/)action\.ya?ml$/];
const K8S_CONTENT = /^\s*apiVersion:\s*\S+[\s\S]*^\s*kind:\s*\S+/m;
const CFN_CONTENT = /AWSTemplateFormatVersion|^\s*Type:\s*['"]?AWS::[A-Za-z0-9]+::/m;
const COMPOSE_PATH = /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
/** Infrastructure-as-code inputs for Checkov, Trivy and KICS. */
const IAC: FileMatcher = {
  extensions: ['.tf', '.tfvars', '.bicep'],
  basenames: DOCKERFILE.basenames,
  paths: [...DOCKERFILE.paths!, COMPOSE_PATH, ...WORKFLOWS, /(^|\/)(charts?|k8s|kubernetes|manifests?|deploy|helm|infra|cloudformation|cfn)\/.+\.(ya?ml|json)$/],
  content: /resource\s+"|provider\s+"|module\s+"|variable\s+"|^\s*FROM\s|^\s*apiVersion:|AWSTemplateFormatVersion|AWS::|^\s*services:|^\s*on:|^\s*jobs:|\$schema.*deploymentTemplate|^\s*resource\s/m,
};
const TEXT_EXTENSIONS = [
  ...JS, '.py', '.go', '.rb', '.php', '.java', '.kt', '.kts', '.scala', '.cs', '.rs', '.c', '.cc', '.cpp', '.h', '.hpp',
  '.swift', '.sh', '.bash', '.zsh', '.ps1', '.sql', '.md', '.mdx', '.rst', '.txt', '.json', ...YAML, '.toml', '.ini',
  '.cfg', '.conf', '.env', '.properties', '.xml', '.html', '.vue', '.svelte', '.tf', '.tfvars', '.proto', '.gradle',
];
/** Secret scanners read all text, including .env files and configuration. */
const ALL_TEXT: FileMatcher = { anyText: true };

/**
 * Configuration file names some installed tool would discover and honour.
 * They are never copied into any scan directory, so no tool can pick up a
 * repository's suppressions, plugins, hooks or custom rules (several of
 * these formats can run code: eslint.config.js, .pylintrc init-hook, mypy
 * plugins, .rubocop.yml require, phpstan bootstrap, .checkov external checks,
 * markdownlint .cjs rules, sqlfluff python templater, prisma.config.ts...).
 * The built-in secrets probe still scans their diffs.
 */
export const TOOL_CONFIG_FILES: RegExp[] = [
  /^\.eslintrc(\..+)?$/, /^eslint\.config\.[cm]?[jt]s$/, /^\.eslintignore$/,
  /^\.gitleaks(ignore|\.toml)$/, /^\.secrets\.baseline$/, /^\.bandit$/,
  /^\.?pylintrc$/, /^\.?mypy\.ini$/, /^setup\.(cfg|py)$/, /^tox\.ini$/, /^pyproject\.toml$/, /^\.?ruff\.toml$/, /^conftest\.py$/,
  /^\.rubocop(_todo)?\.ya?ml$/, /^Gemfile(\.lock)?$/, /\.gemspec$/,
  /^phpstan\.neon(\.dist)?$/, /^phpstan\.dist\.neon$/, /^psalm\.xml(\.dist)?$/, /^\.?phpcs\.xml(\.dist)?$/, /^composer\.(json|lock)$/,
  /^\.checkov\.ya?ml$/, /^trivy\.ya?ml$/, /^\.trivyignore(\.yaml)?$/, /^kics\.(config|ya?ml|json|toml)$/, /^\.njsscan$/,
  /^\.?zizmor\.ya?ml$/, /^actionlint\.ya?ml$/, /^\.yamllint(\.ya?ml)?$/, /^\.markdownlint(rc|-cli2)?(\..+)?$/, /^\.markdownlintignore$/,
  /^\.sqlfluff(ignore)?$/, /^\.squawk\.toml$/, /^buf(\.work|\.gen)?\.ya?ml$/, /^buf\.lock$/, /^\.tflint\.hcl$/, /^\.cfnlintrc(\.ya?ml)?$/,
  /^_?\.?typos\.toml$/, /^\.hadolint\.ya?ml$/, /^\.shellcheckrc$/, /^\.editorconfig$/, /^biome\.jsonc?$/, /^\.?oxlintrc\.json$/,
  /^\.stylelintrc(\..+)?$/, /^stylelint\.config\.[cm]?[jt]s$/, /^\.htmlhintrc$/, /^detekt(-config)?\.ya?ml$/, /^\.kube-linter\.ya?ml$/,
  /^prisma\.config\.[cm]?[jt]s$/, /^package(-lock)?\.json$/, /^go\.(mod|sum|work)$/, /^Cargo\.(toml|lock)$/, /^\.?revive\.toml$/,
  /^\.golangci\.(ya?ml|toml|json)$/, /^\.clj-kondo$/, /^\.ktlint$/, /^checkstyle(-suppressions)?\.xml$/, /^ruleset\.xml$/,
];

const goEnv: Record<string, string> = {
  GOFLAGS: '-mod=mod -buildvcs=false', GOPROXY: 'off', GOSUMDB: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off',
  GOENV: 'off', GOTELEMETRY: 'off', CGO_ENABLED: '0', GOPATH: '{out}/gopath', GOCACHE: '{out}/gocache', GOMODCACHE: '{out}/gopath/mod',
};
/** Framework-owned module file so Go tools see a module without reading the repository's go.mod (replace/toolchain lines). */
const GO_MODULE = { 'go.mod': 'module pullpilot.invalid/scan\n\ngo 1.24\n' };

export const LINTER_TOOLS: LinterTool[] = [
  // ------------------------------------------------------------------ security
  {
    id: 'gitleaks', name: 'Gitleaks', kind: 'SECURITY', languages: ['All text files (secrets)'], version: '8.24.0', licence: 'MIT',
    match: ALL_TEXT, bin: 'gitleaks',
    args: ['dir', '{src}', '--no-banner', '--redact', '--report-format', 'sarif', '--report-path', '{out}/gitleaks.sarif', '--exit-code', '0', '--log-level', 'error', '--config', '{config}/gitleaks.toml'],
    output: { from: 'file', name: 'gitleaks.sarif' }, okExitCodes: [0], parse: p.parseGitleaksSarif,
  },
  {
    id: 'trufflehog', name: 'TruffleHog', kind: 'SECURITY', languages: ['All text files (secrets)'], version: '3.88.0', licence: 'AGPL-3.0',
    match: ALL_TEXT, bin: 'trufflehog',
    // --no-verification: verifying a candidate would send it to the provider's API.
    args: ['filesystem', '{src}', '--json', '--no-verification', '--no-update', '--no-color'],
    output: { from: 'stdout' }, okExitCodes: [0], emptyOutputOk: true, parse: p.parseTrufflehog,
  },
  {
    id: 'detect-secrets', name: 'detect-secrets', kind: 'SECURITY', languages: ['All text files (secrets)'], version: '1.5.0', licence: 'Apache-2.0',
    match: ALL_TEXT, bin: 'detect-secrets', args: ['scan', '--all-files', '--no-verify', '.'],
    output: { from: 'stdout' }, okExitCodes: [0], parse: p.parseDetectSecrets,
  },
  {
    id: 'bandit', name: 'Bandit', kind: 'SECURITY', languages: ['Python'], version: '1.8.3', licence: 'Apache-2.0',
    match: { extensions: ['.py'] }, bin: 'bandit', args: ['-r', '.', '-f', 'json', '-q', '--exit-zero'],
    output: { from: 'stdout' }, okExitCodes: [0], parse: p.parseBandit,
  },
  {
    id: 'gosec', name: 'gosec', kind: 'SECURITY', languages: ['Go'], version: '2.22.2', licence: 'Apache-2.0',
    match: { extensions: ['.go'] }, bin: 'gosec',
    args: ['-fmt=sarif', '-out={out}/gosec.sarif', '-no-fail', '-quiet', '-exclude-generated', './...'],
    output: { from: 'file', name: 'gosec.sarif' }, okExitCodes: [0, 1], env: goEnv, setupFiles: GO_MODULE, timeoutMs: 120_000,
    parse: p.parseGosecSarif,
  },
  {
    id: 'njsscan', name: 'njsscan', kind: 'SECURITY', languages: ['JavaScript', 'TypeScript (Node.js)'], version: '0.4.3', licence: 'LGPL-3.0',
    match: { extensions: JS }, bin: 'njsscan', args: ['--sarif', '-o', '{out}/njsscan.sarif', '.'],
    output: { from: 'file', name: 'njsscan.sarif' }, okExitCodes: [0, 1], timeoutMs: 120_000, parse: p.parseNjsscanSarif,
  },
  {
    id: 'checkov', name: 'Checkov', kind: 'SECURITY', languages: ['Terraform', 'CloudFormation', 'Kubernetes', 'Dockerfile', 'GitHub Actions', 'Helm', 'Bicep'],
    version: '3.2.382', licence: 'Apache-2.0', match: IAC, bin: 'checkov',
    args: ['-d', '.', '-o', 'json', '--quiet', '--compact', '--soft-fail', '--skip-download', '--skip-results-upload',
      '--skip-framework', 'secrets', 'sca_package', 'sca_image', '--config-file', '{config}/checkov.yaml'],
    output: { from: 'stdout' }, okExitCodes: [0], timeoutMs: 150_000,
    env: { BC_SKIP_MAPPING: 'TRUE', CHECKOV_RUN_SCA_PACKAGE_SCAN_V2: 'false', LOG_LEVEL: 'ERROR', PYTHONDONTWRITEBYTECODE: '1' },
    parse: p.parseCheckov,
  },
  {
    id: 'trivy-config', name: 'Trivy (misconfiguration)', kind: 'SECURITY', languages: ['Terraform', 'CloudFormation', 'Kubernetes', 'Dockerfile', 'Helm'],
    version: '0.60.0', licence: 'Apache-2.0', match: IAC, bin: 'trivy',
    args: ['config', '--format', 'sarif', '--output', '{out}/trivy.sarif', '--skip-check-update', '--cache-dir', '{out}/trivy-cache',
      '--quiet', '--exit-code', '0', '{src}'],
    output: { from: 'file', name: 'trivy.sarif' }, okExitCodes: [0], timeoutMs: 120_000, parse: p.parseTrivySarif,
  },
  {
    id: 'kics', name: 'KICS', kind: 'SECURITY', languages: ['Terraform', 'CloudFormation', 'Kubernetes', 'Dockerfile', 'Docker Compose', 'Ansible', 'OpenAPI'],
    version: '2.1.5', licence: 'Apache-2.0', match: IAC, bin: 'kics',
    // --disable-full-descriptions: KICS otherwise downloads rule descriptions.
    args: ['scan', '-p', '{src}', '-o', '{out}', '--report-formats', 'sarif', '--output-name', 'kics', '--no-progress',
      '--disable-full-descriptions', '--ci', '--ignore-on-exit', 'results', '--tmp-path', '{out}/kics-tmp'],
    output: { from: 'file', name: 'kics.sarif' }, okExitCodes: [0], timeoutMs: 150_000, parse: p.parseKicsSarif,
  },
  {
    id: 'zizmor', name: 'zizmor', kind: 'SECURITY', languages: ['GitHub Actions'], version: '1.5.1', licence: 'MIT',
    match: { paths: WORKFLOWS }, bin: 'zizmor', args: ['--offline', '--format', 'sarif', '--no-progress', '{src}'],
    output: { from: 'stdout' }, okExitCodes: [0, 10, 11, 12, 13, 14], parse: p.parseZizmorSarif,
  },
  {
    id: 'flawfinder', name: 'Flawfinder', kind: 'SECURITY', languages: ['C', 'C++'], version: '2.0.19', licence: 'GPL-2.0-or-later',
    match: { extensions: ['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp'] }, bin: 'flawfinder', args: ['--sarif', '--minlevel=2', '.'],
    output: { from: 'stdout' }, okExitCodes: [0], parse: p.parseFlawfinderSarif,
  },
  {
    id: 'psalm', name: 'Psalm (taint analysis)', kind: 'SECURITY', languages: ['PHP'], version: '6.8.8', licence: 'MIT',
    match: { extensions: ['.php'] }, bin: 'psalm',
    args: ['--config={src}/.pullpilot-psalm.xml', '--taint-analysis', '--output-format=sarif', '--no-cache', '--no-progress', '--threads=1', '--no-suggestions'],
    output: { from: 'stdout' }, okExitCodes: [0, 2], timeoutMs: 120_000,
    // Psalm resolves projectFiles relative to its config, so the framework writes it into the scan root.
    setupFiles: { '.pullpilot-psalm.xml': '<?xml version="1.0"?>\n<psalm errorLevel="4" phpVersion="8.2" findUnusedCode="false" findUnusedBaselineEntry="false" resolveFromConfigFile="true">\n  <projectFiles><directory name="." /></projectFiles>\n</psalm>\n' },
    parse: p.parsePsalmSarif,
  },
  {
    id: 'kube-linter', name: 'KubeLinter', kind: 'SECURITY', languages: ['Kubernetes manifests'], version: '0.7.2', licence: 'Apache-2.0',
    match: { extensions: YAML, content: K8S_CONTENT }, bin: 'kube-linter',
    args: ['lint', '--format', 'sarif', '--config', '{config}/kube-linter.yaml', '{src}'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], parse: p.parseKubeLinterSarif,
  },

  // ------------------------------------------------------------------ JavaScript / web
  {
    id: 'eslint', name: 'ESLint (+ eslint-plugin-security)', kind: 'QUALITY', languages: ['JavaScript', 'TypeScript'], version: '9.22.0', licence: 'MIT',
    match: { extensions: JS }, bin: 'eslint',
    // Bundled flat config only; --config also disables config-file lookup in the repository.
    args: ['--config', '{config}/eslint.config.mjs', '--format', 'json', '--no-error-on-unmatched-pattern', '--no-warn-ignored', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], local: false, timeoutMs: 120_000, parse: p.parseEslint,
  },
  {
    id: 'biome', name: 'Biome', kind: 'QUALITY', languages: ['JavaScript', 'TypeScript', 'JSON', 'CSS'], version: '1.9.4', licence: 'MIT OR Apache-2.0',
    match: { extensions: [...JS, '.json', '.jsonc', '.css'] }, bin: 'biome',
    args: ['lint', '--reporter=github', '--config-path={config}/biome', '--no-errors-on-unmatched', '--max-diagnostics=500', '--vcs-enabled=false', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], emptyOutputOk: true, parse: p.parseBiomeGithub,
  },
  {
    id: 'oxlint', name: 'Oxlint', kind: 'QUALITY', languages: ['JavaScript', 'TypeScript'], version: '0.16.0', licence: 'MIT',
    match: { extensions: JS }, bin: 'oxlint', args: ['--format=github', '-c', '{config}/oxlintrc.json', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], emptyOutputOk: true, parse: p.parseOxlintGithub,
  },
  {
    id: 'stylelint', name: 'Stylelint', kind: 'QUALITY', languages: ['CSS', 'SCSS'], version: '16.16.0', licence: 'MIT',
    match: { extensions: ['.css', '.scss'] }, bin: 'stylelint',
    args: ['--config', '{config}/stylelint.config.json', '--config-basedir', '{config}', '--formatter', 'json',
      '--output-file', '{out}/stylelint.json', '--allow-empty-input', '--no-cache', '**/*.{css,scss}'],
    output: { from: 'file', name: 'stylelint.json' }, okExitCodes: [0, 2], local: false, parse: p.parseStylelint,
  },
  {
    id: 'htmlhint', name: 'HTMLHint', kind: 'QUALITY', languages: ['HTML'], version: '1.1.4', licence: 'MIT',
    match: { extensions: ['.html', '.htm'] }, bin: 'htmlhint', args: ['--config', '{config}/htmlhintrc.json', '--format', 'json', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], parse: p.parseHtmlhint,
  },

  // ------------------------------------------------------------------ Python
  {
    id: 'ruff', name: 'Ruff', kind: 'QUALITY', languages: ['Python'], version: '0.11.0', licence: 'MIT',
    match: { extensions: ['.py', '.pyi'] }, bin: 'ruff',
    // --isolated ignores every pyproject/ruff.toml; the rule set is fixed here.
    args: ['check', '--isolated', '--no-cache', '--output-format=json', '--exit-zero', '--select=E4,E7,E9,F,B', '.'],
    output: { from: 'stdout' }, okExitCodes: [0], parse: p.parseRuff,
  },
  {
    id: 'pylint', name: 'Pylint', kind: 'QUALITY', languages: ['Python'], version: '3.3.6', licence: 'GPL-2.0-or-later',
    match: { extensions: ['.py'] }, bin: 'pylint',
    // --rcfile disables discovery (a repository .pylintrc init-hook would run code). Bit flags 1-16 are message classes.
    args: ['--rcfile={config}/pylintrc', '--output-format=json', '--recursive=y', '--persistent=n', '--jobs=1', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, ...Array.from({ length: 31 }, (_, i) => i + 1)], timeoutMs: 120_000, parse: p.parsePylint,
  },
  {
    id: 'mypy', name: 'mypy (no-install mode)', kind: 'QUALITY', languages: ['Python'], version: '1.15.0', licence: 'MIT',
    match: { extensions: ['.py', '.pyi'] }, bin: 'mypy',
    // Fixed config (no plugins); imports outside the changed files are not resolved or installed.
    args: ['--config-file={config}/mypy.ini', '--output=json', '--ignore-missing-imports', '--follow-imports=skip',
      '--explicit-package-bases', '--no-incremental', '--cache-dir={out}/mypy-cache', '--no-error-summary', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], emptyOutputOk: true, timeoutMs: 120_000, parse: p.parseMypy,
  },

  // ------------------------------------------------------------------ Go / Ruby / PHP
  {
    id: 'revive', name: 'revive', kind: 'QUALITY', languages: ['Go'], version: '1.7.0', licence: 'MIT',
    match: { extensions: ['.go'] }, bin: 'revive', args: ['-config', '{config}/revive.toml', '-formatter', 'json', './...'],
    output: { from: 'stdout' }, okExitCodes: [0], emptyOutputOk: true, env: goEnv, setupFiles: GO_MODULE, parse: p.parseRevive,
  },
  {
    id: 'rubocop', name: 'RuboCop', kind: 'QUALITY', languages: ['Ruby'], version: '1.74.0', licence: 'MIT',
    match: { extensions: ['.rb', '.rake'] }, bin: 'rubocop',
    // -c forces the bundled config for every file: a repository .rubocop.yml `require:` would load Ruby code.
    args: ['-c', '{config}/rubocop.yml', '--format', 'json', '--cache', 'false', '--no-server', '--force-exclusion', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], timeoutMs: 120_000, parse: p.parseRubocop,
  },
  {
    id: 'phpstan', name: 'PHPStan', kind: 'QUALITY', languages: ['PHP'], version: '2.1.8', licence: 'MIT',
    match: { extensions: ['.php'] }, bin: 'phpstan',
    args: ['analyse', '--configuration={config}/phpstan.neon', '--error-format=json', '--no-progress', '--no-interaction', '--memory-limit=512M', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], env: { PHPSTAN_TMP: '{out}/phpstan' }, timeoutMs: 120_000, parse: p.parsePhpstan,
  },
  {
    id: 'phpcs', name: 'PHP_CodeSniffer', kind: 'QUALITY', languages: ['PHP'], version: '3.12.0', licence: 'BSD-3-Clause',
    match: { extensions: ['.php'] }, bin: 'phpcs',
    args: ['--standard=PSR12', '--report=json', '--extensions=php', '--no-cache', '--no-colors', '-q', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1, 2], parse: p.parsePhpcs,
  },

  // ------------------------------------------------------------------ JVM
  {
    id: 'pmd', name: 'PMD', kind: 'QUALITY', languages: ['Java'], version: '7.11.0', licence: 'BSD-style',
    match: { extensions: ['.java'] }, bin: 'pmd',
    args: ['check', '--dir', '{src}', '--rulesets', 'rulesets/java/quickstart.xml', '--format', 'sarif', '--report-file', '{out}/pmd.sarif',
      '--no-cache', '--no-progress', '--no-fail-on-violation', '--no-fail-on-error'],
    output: { from: 'file', name: 'pmd.sarif' }, okExitCodes: [0], timeoutMs: 120_000, parse: p.parsePmdSarif,
  },
  {
    id: 'checkstyle', name: 'Checkstyle', kind: 'QUALITY', languages: ['Java'], version: '10.21.4', licence: 'LGPL-2.1-or-later',
    match: { extensions: ['.java'] }, bin: 'checkstyle',
    args: ['-c', '{config}/checkstyle.xml', '-f', 'sarif', '-o', '{out}/checkstyle.sarif', '{src}'],
    // Checkstyle exits with the number of errors.
    output: { from: 'file', name: 'checkstyle.sarif' }, okExitCodes: Array.from({ length: 250 }, (_, i) => i), timeoutMs: 120_000,
    parse: p.parseCheckstyleSarif,
  },
  {
    id: 'ktlint', name: 'ktlint', kind: 'QUALITY', languages: ['Kotlin'], version: '1.5.0', licence: 'MIT',
    match: { extensions: ['.kt', '.kts'] }, bin: 'ktlint',
    args: ['--reporter=sarif,output={out}/ktlint.sarif', '--relative', '--log-level=error', '**/*.kt', '**/*.kts'],
    output: { from: 'file', name: 'ktlint.sarif' }, okExitCodes: [0, 1], timeoutMs: 120_000, parse: p.parseKtlintSarif,
  },
  {
    id: 'detekt', name: 'detekt', kind: 'QUALITY', languages: ['Kotlin'], version: '1.23.8', licence: 'Apache-2.0',
    match: { extensions: ['.kt', '.kts'] }, bin: 'detekt-cli',
    args: ['--input', '{src}', '--base-path', '{src}', '--config', '{config}/detekt.yml', '--build-upon-default-config', '--report', 'sarif:{out}/detekt.sarif'],
    output: { from: 'file', name: 'detekt.sarif' }, okExitCodes: [0, 2], timeoutMs: 150_000, parse: p.parseDetektSarif,
  },

  // ------------------------------------------------------------------ C / C++
  {
    id: 'cppcheck', name: 'Cppcheck', kind: 'QUALITY', languages: ['C', 'C++'], version: '2.10', licence: 'GPL-3.0-or-later',
    match: { extensions: ['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp'] }, bin: 'cppcheck',
    args: ['--xml', '--xml-version=2', '--output-file={out}/cppcheck.xml', '--enable=warning,performance,portability', '--quiet',
      '--suppress=missingIncludeSystem', '--error-exitcode=0', '-j', '1', '.'],
    output: { from: 'file', name: 'cppcheck.xml' }, okExitCodes: [0], timeoutMs: 120_000, parse: p.parseCppcheckXml,
  },

  // ------------------------------------------------------------------ shell / containers / CI
  {
    id: 'shellcheck', name: 'ShellCheck', kind: 'QUALITY', languages: ['Shell'], version: '0.10.0', licence: 'GPL-3.0-or-later',
    match: { extensions: ['.sh', '.bash', '.ksh', '.bats'] }, bin: 'shellcheck',
    // --norc: never read a repository .shellcheckrc; no -x, so `source` targets are not followed.
    args: ['--norc', '--format=json1', '--severity=style', '{files}'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], parse: p.parseShellcheck,
  },
  {
    id: 'hadolint', name: 'Hadolint', kind: 'QUALITY', languages: ['Dockerfile'], version: '2.12.0', licence: 'GPL-3.0',
    match: DOCKERFILE, bin: 'hadolint', args: ['--no-fail', '--format', 'json', '--config', '{config}/hadolint.yaml', '{files}'],
    output: { from: 'stdout' }, okExitCodes: [0], emptyOutputOk: true, parse: p.parseHadolint,
  },
  {
    id: 'actionlint', name: 'actionlint', kind: 'QUALITY', languages: ['GitHub Actions'], version: '1.7.7', licence: 'MIT',
    match: { paths: [WORKFLOWS[0]] }, bin: 'actionlint', args: ['-format', '{{json .}}', '-no-color', '{files}'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], emptyOutputOk: true, parse: p.parseActionlint,
  },
  {
    id: 'yamllint', name: 'yamllint', kind: 'QUALITY', languages: ['YAML'], version: '1.36.0', licence: 'GPL-3.0',
    match: { extensions: YAML }, bin: 'yamllint', args: ['-f', 'parsable', '-c', '{config}/yamllint.yaml', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], emptyOutputOk: true, parse: p.parseYamllint,
  },
  {
    id: 'markdownlint', name: 'markdownlint-cli', kind: 'QUALITY', languages: ['Markdown'], version: '0.44.0', licence: 'MIT',
    match: { extensions: ['.md', '.markdown'] }, bin: 'markdownlint', args: ['--json', '--dot', '--config', '{config}/markdownlint.json', '.'],
    output: { from: 'stderr' }, okExitCodes: [0, 1], emptyOutputOk: true, parse: p.parseMarkdownlint,
  },

  // ------------------------------------------------------------------ SQL / schemas / IaC quality
  {
    id: 'sqlfluff', name: 'SQLFluff', kind: 'QUALITY', languages: ['SQL'], version: '3.3.1', licence: 'MIT',
    match: { extensions: ['.sql'] }, bin: 'sqlfluff',
    // --ignore-local-config + raw templater: a repository .sqlfluff could select the Python templater.
    args: ['lint', '--format', 'json', '--dialect', 'ansi', '--ignore-local-config', '--config', '{config}/sqlfluff.cfg', '--nofail', '--processes', '1', '.'],
    output: { from: 'stdout' }, okExitCodes: [0], timeoutMs: 120_000, parse: p.parseSqlfluff,
  },
  {
    id: 'squawk', name: 'Squawk', kind: 'QUALITY', languages: ['PostgreSQL migrations'], version: '1.6.1', licence: 'Apache-2.0 OR MIT',
    match: { extensions: ['.sql'], within: [/(^|\/)(migrations?|migrate|db)\//i] }, bin: 'squawk', args: ['--reporter=json', '{files}'],
    output: { from: 'stdout' }, okExitCodes: [0, 1], emptyOutputOk: true, parse: p.parseSquawk,
  },
  {
    id: 'buf', name: 'Buf lint', kind: 'QUALITY', languages: ['Protocol Buffers'], version: '1.50.0', licence: 'Apache-2.0',
    match: { extensions: ['.proto'] }, bin: 'buf',
    args: ['lint', '--error-format=json', '--config', '{"version":"v2","lint":{"use":["STANDARD"]}}', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 100], emptyOutputOk: true, env: { BUF_CACHE_DIR: '{out}/buf-cache' }, parse: p.parseBuf,
  },
  {
    id: 'prisma-validate', name: 'Prisma validate', kind: 'QUALITY', languages: ['Prisma schema'], version: '6.19.3', licence: 'Apache-2.0',
    match: { extensions: ['.prisma'] }, bin: 'prisma', args: ['validate', '--schema', '{file}'], perFile: true,
    output: { from: 'stderr' }, okExitCodes: [0, 1], emptyOutputOk: true,
    env: { CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1', PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING: '1' },
    parse: p.parsePrismaValidate,
  },
  {
    id: 'tflint', name: 'TFLint', kind: 'QUALITY', languages: ['Terraform'], version: '0.55.1', licence: 'MPL-2.0',
    match: { extensions: ['.tf'] }, bin: 'tflint',
    // Bundled config: built-in terraform ruleset only, no plugins and no module calls (plugins are executables).
    args: ['--config={config}/tflint.hcl', '--format=sarif', '--recursive', '--force', '--no-color'],
    output: { from: 'stdout' }, okExitCodes: [0], env: { TFLINT_PLUGIN_DIR: '{out}/tflint-plugins' }, parse: p.parseTflintSarif,
  },
  {
    id: 'cfn-lint', name: 'cfn-lint', kind: 'QUALITY', languages: ['CloudFormation'], version: '1.30.0', licence: 'MIT-0',
    match: { extensions: [...YAML, '.json', '.template'], content: CFN_CONTENT }, bin: 'cfn-lint',
    args: ['--format', 'json', '--non-zero-exit-code', 'none', '--', '{files}'],
    output: { from: 'stdout' }, okExitCodes: [0], emptyOutputOk: true, timeoutMs: 120_000, parse: p.parseCfnLint,
  },
  {
    id: 'typos', name: 'typos', kind: 'QUALITY', languages: ['Source code and docs (spelling)'], version: '1.30.2', licence: 'MIT OR Apache-2.0',
    match: { extensions: TEXT_EXTENSIONS }, bin: 'typos', args: ['--format', 'json', '--isolated', '.'],
    output: { from: 'stdout' }, okExitCodes: [0, 2], emptyOutputOk: true, parse: p.parseTypos,
  },
];

export const LINTER_IDS = new Set(LINTER_TOOLS.map(tool => tool.id));

export function linterById(id: string): LinterTool | undefined {
  return LINTER_TOOLS.find(tool => tool.id === id);
}
