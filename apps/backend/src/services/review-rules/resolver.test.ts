import { describe, expect, it, vi } from 'vitest';
import { RULE_PACKS } from './packs';
import { resolveRules, parseReviewRules, normalizeRulePath, parseRuleScope, matchesScope, rolloutMode, ruleReceipt } from './resolver';
import { ConfigService, DEFAULT_AIPR_CONFIG } from '../config.service';
import { resolveGroupRules } from './planner';
import { RulesService, type RuleRecord } from '../rules.service';
import { planReviewGroups } from '../review-groups';
import { BaseAiProvider, type JsonCompletionRequest } from '../ai/providers/base.provider';

const enabled = { version: 1 as const, builtin_packs: true, scoped: [] };
const select = (path: string) => resolveRules([path], [], enabled, [], 'on');
const diff = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old();\n+eval(input);`;

describe('per-file review rules', () => {
  it.each([
    ['.github/workflows/ci.yml', 'github-actions'], ['.github/actions.yml', 'yaml-json'],
    ['package.json', 'manifests'], ['src/package.json', 'manifests'], ['Cargo.toml', 'manifests'],
    ['Dockerfile', 'dockerfile'], ['deploy/Dockerfile.prod', 'dockerfile'], ['infra/main.tf', 'terraform'],
    ['src/main.ts', 'javascript-typescript'], ['src/main.py', 'python'], ['src/Main.java', 'java'],
    ['main.go', 'go'], ['src/main.rs', 'rust'], ['settings.json', 'yaml-json'],
    ['src/view.phtml', 'php'], ['src/App.kt', 'kotlin'], ['build.gradle.kts', 'kotlin'],
    ['src/main.c', 'c-cpp'], ['include/api.hpp', 'c-cpp'], ['App.cs', 'csharp'],
    ['app/user.rb', 'ruby'], ['Rakefile', 'ruby'], ['App.swift', 'swift'],
    ['migrations/001.sql', 'sql'], ['api.graphql', 'graphql'], ['query.gql', 'graphql'],
    ['db/schema.prisma', 'prisma'], ['api.proto', 'protobuf'], ['scripts/deploy.sh', 'shell'],
  ])('selects only the specific pack for %s', (path, pack) => {
    const result = select(path);
    expect(result.files[0].packIds).toEqual([pack]);
    expect(result.guidance).toContain(`Pack ${pack}@${RULE_PACKS.find(item => item.id === pack)!.version}`);
    for (const other of RULE_PACKS.filter(item => item.id !== pack)) expect(result.guidance).not.toContain(`Pack ${other.id}@`);
  });
  it('keeps case-sensitive paths and gives unsupported files an honest fallback', () => {
    expect(select('Main.JAVA').files[0]).toMatchObject({ packIds: [], fallback: 'UNKNOWN_FILE_TYPE' });
    expect(select('legacy/file.cob').guidance).toBe('');
    expect(normalizeRulePath('.\\src\\Main.java')).toBe('src/Main.java');
  });
  it.each(['/etc/passwd', '../secret', 'a/../secret', 'C:\\secret', '\\\\host\\share', 'a\npretend', 'a//b'])('rejects unsafe paths: %s', path => {
    expect(() => select(path)).toThrow(/repository-relative/);
  });
  it.each(['[bad', '/absolute/**', '../**', '!src/**', 'src\\*.ts', ''])('rejects invalid selectors: %s', pattern => {
    expect(() => parseRuleScope({ include: [pattern] })).toThrow();
  });
  it('combines matching owner rules, honors exclusions and keeps rules separate from pack guidance', () => {
    const config = parseReviewRules({ version: 1, scoped: [
      { id: 'all-ts', include: ['src/**/*.{ts,tsx}'], guideline: 'Preserve authorization' },
      { id: 'production', include: ['src/**'], exclude: ['**/*.test.ts'], guideline: 'Preserve idempotency' },
    ] })!;
    const result = resolveRules(['src/a.ts', 'src/a.test.ts', 'docs/a.md'], ['Global policy'], config, [], 'on');
    expect(result.ownerRules).toHaveLength(3);
    expect(result.ownerRules[0]).toBe('Global policy');
    expect(result.ownerRules[2]).toContain('ONLY to ["src/a.ts"]');
    expect(result.files.find(file => file.path === 'src/a.test.ts')?.ownerRuleIds).toEqual(['config:all-ts']);
    expect(result.files.find(file => file.path === 'docs/a.md')?.ownerRuleIds).toEqual([]);
    expect(result.guidance).not.toContain('Preserve idempotency');
    expect(resolveRules(['src/a.ts', 'src/a.ts'], [], enabled, [], 'on').guidance.match(/Pack javascript-typescript@/g)).toHaveLength(1);
  });
  it('normalizes ordering and deduplicates paths for stable saved hashes', () => {
    expect(resolveRules(['b.go', 'a.py'], [], enabled, [], 'on')).toEqual(resolveRules(['a.py', 'b.go', 'a.py'], [], enabled, [], 'on'));
    expect(select('a.py').hash).not.toBe(resolveRules(['a.py'], ['new rule'], enabled, [], 'on').hash);
    expect(JSON.stringify(ruleReceipt(select('a.py')))).not.toContain('Trace file');
  });
  it('keeps legacy prompts unchanged and supports opt-in, shadow and canaries', () => {
    expect(resolveRules(['a.ts'], ['existing'], undefined, [], 'on')).toMatchObject({ ownerRules: ['existing'], guidance: '' });
    expect(resolveRules(['a.ts'], [], enabled).guidance).toBe('');
    const shadow = resolveRules(['a.ts'], [], enabled, [], 'shadow');
    expect(shadow.files[0].packIds).toEqual(['javascript-typescript']);
    expect(shadow.guidance).toBe('');
    expect(shadow.candidatePromptBytes).toBeGreaterThan(shadow.promptBytes);
    expect(rolloutMode({ REVIEW_RULE_PACKS_MODE: 'on', REVIEW_RULE_PACKS_REPOSITORIES: 'r1, r2' }, 'r2')).toBe('on');
    expect(rolloutMode({ REVIEW_RULE_PACKS_MODE: 'on', REVIEW_RULE_PACKS_REPOSITORIES: 'r1' }, 'other')).toBe('off');
    expect(() => rolloutMode({ REVIEW_RULE_PACKS_MODE: 'typo' })).toThrow();
  });
  it('bounds mandatory rules instead of truncating them', () => {
    expect(() => resolveRules(['a.ts'], ['x'.repeat(24577)], enabled, [], 'on')).toThrow(/exceed/);
    expect(() => parseRuleScope({ include: Array(21).fill('**') })).toThrow();
    expect(() => resolveRules(Array.from({ length: 101 }, (_, n) => `${n}.go`))).toThrow();
  });
  it('records bounded exclusion diagnostics', () => {
    const result = resolveRules(['a.py'], [], enabled, Array.from({ length: 50 }, (_, n) => ({
      id: `r${n}`, include: ['other/**'], guideline: 'Preserve behavior',
    })), 'on');
    expect(result.files[0].excludedRuleIds).toHaveLength(20);
    expect(result.files[0].excludedRuleCount).toBe(50);
  });
  it('fits all language packs together without dropping owner rules or changing opt-out', () => {
    const paths = ['a.php', 'a.kt', 'a.cpp', 'a.cs', 'a.rb', 'a.swift', 'a.sql', 'a.graphql', 'a.prisma', 'a.proto', 'a.sh'];
    const result = resolveRules(paths, ['Keep tenant isolation'], enabled, [], 'on');
    expect(result.files.every(file => file.packIds.length === 1)).toBe(true);
    expect(result.promptBytes).toBeLessThanOrEqual(24 * 1024);
    expect(result.ownerRules).toEqual(['Keep tenant isolation']);
    expect(resolveRules(paths, [], { ...enabled, builtin_packs: false }, [], 'on').guidance).toBe('');
    expect(resolveRules(paths, [], enabled, [], 'off').guidance).toBe('');
  });
  it('requires reviewed buggy, fixed and non-trigger examples for every pack and bounded guidance', () => {
    const ids = new Set<string>();
    for (const pack of RULE_PACKS) {
      expect(ids.has(pack.id)).toBe(false); ids.add(pack.id);
      expect(pack.rules.length).toBeGreaterThan(0);
      expect(Buffer.byteLength(pack.rules.map(rule => rule.guidance).join('\n'))).toBeLessThan(4096);
      for (const rule of pack.rules) {
        expect(ids.has(rule.id)).toBe(false); ids.add(rule.id);
        expect(rule.trigger.length).toBeGreaterThan(15);
        expect(rule.rationale.length).toBeGreaterThan(15);
        expect(new Set([rule.buggy, rule.fixed, rule.nonTrigger]).size).toBe(3);
      }
    }
  });
});

describe('configuration and dashboard scope', () => {
  it.each([
    { version: 2 }, { version: 1, builtin_packs: 'yes' }, { version: 1, scoped: null }, { version: 1, scoped: [{}] },
    { version: 1, scoped: [{ id: 'x', guideline: 'g' }] },
    { version: 1, scoped: [{ id: 'x', include: ['**'], guideline: 'g' }, { id: 'x', include: ['**'], guideline: 'g' }] },
  ])('rejects invalid new configuration without fallback', raw => {
    expect(() => ConfigService.parseConfigYaml(`review_rules: ${JSON.stringify(raw)}`)).toThrow(/Invalid review rules/);
  });
  it('does not swallow invalid committed configuration or continue to another candidate', async () => {
    const getFileContent = vi.fn(async () => 'review_rules: {version: 999}');
    await expect(ConfigService.fetchRepoConfig({ getFileContent } as never, 'o', 'r', 'base-sha')).rejects.toThrow(/version/);
    expect(getFileContent).toHaveBeenCalledOnce();
    expect(getFileContent).toHaveBeenCalledWith('o', 'r', '.aipr.yml', 'base-sha');
    expect(() => ConfigService.parseConfigYaml('review_rules: [')).toThrow();
    expect(ConfigService.parseConfigYaml('')).toEqual(DEFAULT_AIPR_CONFIG);
  });
  const rule: RuleRecord = { id: 'r1', name: 'No eval', guideline: 'Do not use eval', pattern: 'eval\\(',
    description: null, enforcement: 'BOTH', enabled: true, severity: 'HIGH', category: 'SECURITY',
    include: ['src/**'], exclude: ['**/*.test.ts'] };
  it('applies the identical scope to model and deterministic rules', () => {
    const paths = ['src/app.ts', 'src/app.test.ts', 'other/app.ts'];
    const combined = paths.map(diff).join('\n');
    const evaluation = RulesService.evaluateRules([rule], combined);
    expect(evaluation.violations.map(finding => finding.filePath)).toEqual(['src/app.ts']);
    const plan = planReviewGroups(combined, []);
    const resolved = Object.values(resolveGroupRules(plan, DEFAULT_AIPR_CONFIG, [rule], 'repo', {}));
    expect(resolved.flatMap(item => item.files).filter(file => file.ownerRuleIds.length).map(file => file.path)).toEqual(['src/app.ts']);
    expect(RulesService.mergeGuidelines(['global'], [rule])).toEqual(['global']);
    expect(RulesService.evaluateRules([rule], diff('other/app.ts')).checks[0].status).toBe('SKIPPED');
    expect(RulesService.evaluateRules([{ ...rule, enabled: false }], combined).violations).toEqual([]);
    expect(matchesScope('src/app.test.ts', rule)).toBe(false);
  });
  it('validates dashboard selectors at write time without changing existing unscoped payloads', () => {
    expect(RulesService.validateRule({ name: 'g', guideline: 'g', include: ['../**'] })).toHaveProperty('error');
    expect(RulesService.validateRule({ name: 'g', guideline: 'g', include: ['src/**'] })).toMatchObject({ rule: { include: ['src/**'] } });
    expect(RulesService.validateRule({ name: 'g', guideline: 'g' })).not.toHaveProperty('rule.include');
  });
});

describe('provider-independent guidance', () => {
  class CaptureProvider extends BaseAiProvider {
    request?: JsonCompletionRequest;
    protected async completeJson(request: JsonCompletionRequest) { this.request = request; return { schemaVersion: 2, findings: [] }; }
    async analyzeCode(text: string, rules: string[] = [], context?: never, options?: Parameters<BaseAiProvider['analyzeCode']>[3]) {
      const request = this.prepareReview('GROK', text, rules, context, options);
      return this.reviewResponse(await this.completeJson(request), text, context, request.maxContextChars);
    }
  }
  it('keeps pack guidance outside binding owner instructions without executing examples', async () => {
    const provider = new CaptureProvider('unused-fixture-key');
    const resolved = select('main.go');
    await provider.analyzeCode(diff('main.go'), ['Global owner instruction'], undefined, { reviewGuidance: resolved.guidance });
    const prompt = provider.request!.systemPrompt;
    expect(prompt).toContain('Global owner instruction');
    expect(prompt).toContain('FILE-SPECIFIC INVESTIGATION GUIDANCE');
    expect(prompt).toContain('Pack go@1.0.1');
    expect(prompt).not.toContain('Pack java@');
    expect(prompt).not.toContain(RULE_PACKS.find(pack => pack.id === 'go')!.rules[0].buggy);
  });
});
