import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LINTER_TOOLS, linterById } from './registry';
import { mapPath } from './run-linters';
import { UnparsableOutputError, parseSarif } from './parse-common';

/**
 * Every registered tool is parsed from a realistic sample report in
 * __fixtures__ (shapes taken from each tool's documented output format).
 * Paths are mapped back exactly as run-linters does, against the scan root
 * the fixtures use: /tmp/aipr-lint-T/src.
 */
const ROOT = '/tmp/aipr-lint-T/src';
const FIXTURES = join(__dirname, '__fixtures__');
const fixtureFor = (id: string) => {
  const name = readdirSync(FIXTURES).find(file => file.replace(/\.[^.]+$/, '') === id);
  if (!name) throw new Error(`missing fixture for ${id}`);
  return readFileSync(join(FIXTURES, name), 'utf8');
};

type Expected = [path: string, line: number, ruleId: string, severity: string, category: string];
const EXPECTED: Record<string, Expected[]> = {
  gitleaks: [['config/settings.py', 12, 'aws-access-token', 'HIGH', 'SECURITY'], ['.env.example', 3, 'generic-api-key', 'HIGH', 'SECURITY']],
  trufflehog: [['scripts/deploy.sh', 7, 'AWS', 'HIGH', 'SECURITY'], ['app/client.js', 22, 'Github', 'CRITICAL', 'SECURITY']],
  'detect-secrets': [['config/settings.py', 4, 'Secret Keyword', 'HIGH', 'SECURITY'], ['config/settings.py', 12, 'AWS Access Key', 'HIGH', 'SECURITY'],
    ['keys/id_rsa.txt', 1, 'Private Key', 'HIGH', 'SECURITY']],
  bandit: [['app/views.py', 15, 'B602', 'HIGH', 'SECURITY'], ['app/views.py', 21, 'B301', 'MEDIUM', 'SECURITY'], ['app/views.py', 30, 'B105', 'LOW', 'SECURITY']],
  gosec: [['internal/db/query.go', 18, 'G202', 'HIGH', 'SECURITY'], ['cmd/server/main.go', 31, 'G112', 'MEDIUM', 'SECURITY']],
  njsscan: [['routes/users.js', 9, 'node_sqli_injection', 'HIGH', 'SECURITY']],
  checkov: [['infra/s3.tf', 1, 'CKV_AWS_20', 'MEDIUM', 'SECURITY'], ['infra/s3.tf', 1, 'CKV_AWS_19', 'HIGH', 'SECURITY'], ['Dockerfile', 1, 'CKV_DOCKER_3', 'MEDIUM', 'SECURITY']],
  'trivy-config': [['Dockerfile', 1, 'AVD-DS-0002', 'HIGH', 'SECURITY'], ['infra/s3.tf', 1, 'AVD-AWS-0089', 'LOW', 'SECURITY']],
  kics: [['docker-compose.yml', 8, '610e266e-6c12-4bca-9925-1ed0cd29742b', 'HIGH', 'SECURITY']],
  zizmor: [['.github/workflows/ci.yml', 21, 'zizmor/template-injection', 'HIGH', 'SECURITY'], ['.github/workflows/ci.yml', 14, 'zizmor/artipacked', 'MEDIUM', 'SECURITY']],
  flawfinder: [['native/parse.c', 27, 'FF1004', 'HIGH', 'SECURITY'], ['native/parse.c', 24, 'FF1013', 'MEDIUM', 'SECURITY']],
  psalm: [['src/Repository/UserRepository.php', 31, 'TaintedSql', 'HIGH', 'SECURITY']],
  'kube-linter': [['k8s/api-deployment.yaml', 1, 'privileged-container', 'HIGH', 'SECURITY'], ['k8s/api-deployment.yaml', 1, 'run-as-non-root', 'HIGH', 'SECURITY']],
  eslint: [['src/server.ts', 14, 'security/detect-child-process', 'HIGH', 'SECURITY'], ['src/server.ts', 20, 'no-debugger', 'MEDIUM', 'BUG'],
    ['src/server.ts', 3, '@typescript-eslint/no-unused-vars', 'LOW', 'BUG']],
  biome: [['src/app.js', 4, 'lint/suspicious/noDebugger', 'MEDIUM', 'BUG'], ['src/app.js', 9, 'lint/suspicious/noDoubleEquals', 'LOW', 'BUG'],
    ['src/util.ts', 2, 'lint/correctness/noUnusedVariables', 'MEDIUM', 'BUG']],
  oxlint: [['src/app.js', 4, 'eslint(no-debugger)', 'LOW', 'BUG'], ['src/util.ts', 11, 'eslint(no-self-compare)', 'MEDIUM', 'BUG']],
  stylelint: [['styles/main.css', 7, 'color-no-invalid-hex', 'LOW', 'STYLE'], ['styles/main.css', 12, 'block-no-empty', 'INFO', 'STYLE']],
  htmlhint: [['public/index.html', 14, 'id-unique', 'LOW', 'BUG'], ['public/index.html', 9, 'alt-require', 'INFO', 'BUG']],
  ruff: [['app/service.py', 8, 'F821', 'MEDIUM', 'BUG'], ['app/service.py', 3, 'B006', 'LOW', 'BUG']],
  pylint: [['app/service.py', 8, 'E0602(undefined-variable)', 'MEDIUM', 'BUG'], ['app/service.py', 3, 'W0102(dangerous-default-value)', 'LOW', 'BUG'],
    ['app/service.py', 12, 'C0103(invalid-name)', 'INFO', 'STYLE']],
  mypy: [['app/service.py', 14, 'arg-type', 'MEDIUM', 'BUG'], ['app/models.py', 30, 'return-value', 'MEDIUM', 'BUG']],
  revive: [['internal/db/query.go', 22, 'indent-error-flow', 'INFO', 'BUG'], ['internal/db/query.go', 27, 'error-strings', 'INFO', 'STYLE']],
  rubocop: [['app/controllers/reports_controller.rb', 11, 'Security/Eval', 'MEDIUM', 'SECURITY'], ['app/controllers/reports_controller.rb', 18, 'Lint/UselessAssignment', 'LOW', 'BUG'],
    ['app/controllers/reports_controller.rb', 3, 'Style/StringLiterals', 'INFO', 'STYLE']],
  phpstan: [['src/Controller/OrderController.php', 42, 'variable.undefined', 'MEDIUM', 'BUG'], ['src/Controller/OrderController.php', 57, 'return.type', 'MEDIUM', 'BUG']],
  phpcs: [['src/Controller/OrderController.php', 40, 'PSR12.ControlStructures.ControlStructureSpacing.SpaceAfterKeyword', 'LOW', 'STYLE'],
    ['src/Controller/OrderController.php', 61, 'Generic.Files.LineLength.TooLong', 'INFO', 'STYLE']],
  pmd: [['src/main/java/com/acme/Billing.java', 44, 'EmptyCatchBlock', 'LOW', 'BUG'], ['src/main/java/com/acme/Billing.java', 30, 'CompareObjectsWithEquals', 'MEDIUM', 'BUG']],
  checkstyle: [['src/main/java/com/acme/Money.java', 18, 'equalshashcode', 'INFO', 'MAINTAINABILITY']],
  ktlint: [['app/src/main/kotlin/Repo.kt', 3, 'standard:no-wildcard-imports', 'INFO', 'STYLE']],
  detekt: [['app/src/main/kotlin/Repo.kt', 27, 'detekt.exceptions.SwallowedException', 'INFO', 'BUG'], ['app/src/main/kotlin/Repo.kt', 40, 'detekt.complexity.NestedBlockDepth', 'INFO', 'MAINTAINABILITY']],
  cppcheck: [['native/parse.c', 33, 'nullPointerRedundantCheck', 'LOW', 'BUG'], ['native/parse.c', 41, 'memleak', 'MEDIUM', 'BUG'], ['native/config.cpp', 12, 'passedByValue', 'LOW', 'PERFORMANCE']],
  shellcheck: [['scripts/deploy.sh', 9, 'SC2086', 'LOW', 'BUG'], ['scripts/deploy.sh', 4, 'SC2164', 'MEDIUM', 'BUG'], ['scripts/deploy.sh', 15, 'SC2006', 'INFO', 'STYLE']],
  hadolint: [['Dockerfile', 4, 'DL3008', 'LOW', 'BUG'], ['Dockerfile', 11, 'DL3002', 'MEDIUM', 'SECURITY'], ['Dockerfile', 7, 'SC2046', 'LOW', 'BUG']],
  actionlint: [['.github/workflows/ci.yml', 22, 'expression', 'MEDIUM', 'BUG'], ['.github/workflows/ci.yml', 9, 'runner-label', 'LOW', 'BUG']],
  yamllint: [['config/app.yml', 4, 'key-duplicates', 'LOW', 'BUG'], ['config/app.yml', 9, 'braces', 'INFO', 'STYLE'], ['config/broken.yml', 3, 'syntax', 'MEDIUM', 'BUG']],
  markdownlint: [['docs/setup.md', 12, 'MD022/blanks-around-headings', 'INFO', 'STYLE'], ['docs/setup.md', 20, 'MD040/fenced-code-language', 'INFO', 'STYLE']],
  sqlfluff: [['queries/report.sql', 3, 'AM04', 'LOW', 'MAINTAINABILITY'], ['queries/report.sql', 5, 'CP01', 'INFO', 'STYLE']],
  squawk: [['db/migrations/20261101_add_status.sql', 1, 'adding-not-nullable-field', 'LOW', 'BUG'], ['db/migrations/20261101_add_status.sql', 3, 'require-concurrent-index-creation', 'LOW', 'BUG']],
  buf: [['api/user.proto', 3, 'PACKAGE_VERSION_SUFFIX', 'INFO', 'STYLE'], ['api/user.proto', 11, 'FIELD_LOWER_SNAKE_CASE', 'INFO', 'STYLE']],
  'prisma-validate': [['prisma/schema.prisma', 24, 'P1012', 'MEDIUM', 'BUG']],
  tflint: [['infra/variables.tf', 4, 'terraform_unused_declarations', 'LOW', 'BUG'], ['infra/s3.tf', 1, 'terraform_required_providers', 'LOW', 'BUG']],
  'cfn-lint': [['cfn/template.yaml', 14, 'E3002', 'MEDIUM', 'CORRECTNESS'], ['cfn/template.yaml', 3, 'W2001', 'LOW', 'CORRECTNESS']],
  typos: [['README.md', 7, 'typo', 'INFO', 'STYLE'], ['src/billing.ts', 31, 'typo', 'INFO', 'STYLE']],
};

describe('linter output parsers', () => {
  it('has a fixture and expectations for every registered tool', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(LINTER_TOOLS.map(tool => tool.id).sort());
  });

  it.each(LINTER_TOOLS.map(tool => tool.id))('parses realistic %s output', id => {
    const tool = linterById(id)!;
    const expected = EXPECTED[id];
    const known = new Set(expected.map(([path]) => path));
    const parsed = tool.parse(fixtureFor(id));
    const mapped = parsed.map(r => [mapPath(r.path, ROOT, known), r.line, r.ruleId, r.severity, r.category]);
    expect(mapped).toEqual(expected);
    for (const r of parsed) {
      expect(r.message.length).toBeGreaterThan(0);
      expect(r.message.length).toBeLessThanOrEqual(300);
      expect(r.message).not.toMatch(/[\x00-\x1f]/);
    }
  });

  it('never copies a matched secret into a secret scanner message', () => {
    for (const id of ['gitleaks', 'trufflehog', 'detect-secrets']) {
      for (const r of linterById(id)!.parse(fixtureFor(id))) {
        expect(r.message).toMatch(/redacted/);
        expect(r.message).not.toMatch(/AKIA|ghp_|REDACTED/);
      }
    }
  });

  it('strips the rule suffix from stylelint text and the cop prefix from RuboCop messages', () => {
    expect(linterById('stylelint')!.parse(fixtureFor('stylelint'))[0].message).toBe('Unexpected invalid hex color "#ff00"');
    expect(linterById('rubocop')!.parse(fixtureFor('rubocop'))[0].message).toBe('The use of `eval` is a serious security risk.');
  });

  it('adds CWE ids where the tool reports them', () => {
    expect(linterById('bandit')!.parse(fixtureFor('bandit'))[0].message).toContain('(CWE-78)');
    expect(linterById('cppcheck')!.parse(fixtureFor('cppcheck'))[0].message).toContain("Either the condition '!p' is redundant");
  });

  it.each(LINTER_TOOLS.filter(tool => !tool.emptyOutputOk).map(tool => tool.id))('%s rejects garbage instead of reading it as clean', id => {
    expect(() => linterById(id)!.parse('Traceback (most recent call last):\n  boom')).toThrow(UnparsableOutputError);
  });

  it.each(LINTER_TOOLS.filter(tool => tool.emptyOutputOk).map(tool => tool.id))('%s accepts an empty clean report', id => {
    expect(linterById(id)!.parse('')).toEqual([]);
  });

  it('rejects a SARIF document without runs and skips results without a location', () => {
    expect(() => parseSarif('{"version":"2.1.0"}', { kind: 'QUALITY' })).toThrow(UnparsableOutputError);
    expect(parseSarif(JSON.stringify({ runs: [{ results: [{ ruleId: 'x', message: { text: 'm' } }] }] }), { kind: 'QUALITY' })).toEqual([]);
  });

  it('bounds the number of raw results read from one report', () => {
    const many = JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ code: 'F401', filename: 'a.py', location: { row: i + 1 }, message: 'unused' })));
    expect(linterById('ruff')!.parse(many)).toHaveLength(2000);
  });
});
