'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { MODEL_ENV } = require('./config.cjs');

/** Provider module file and exported class, as compiled into apps/backend/dist. */
const PROVIDER_MODULES = {
  OPENAI: ['openai', 'OpenAiProvider'], GEMINI: ['gemini', 'GeminiProvider'], CLAUDE: ['claude', 'ClaudeProvider'],
  GROK: ['grok', 'GrokProvider'], GROQ: ['groq', 'GroqProvider'], DEEPSEEK: ['deepseek', 'DeepSeekProvider'],
  OLLAMA: ['ollama', 'OllamaProvider'],
};

class EngineError extends Error {}

const SDKS = { CLAUDE: '@anthropic-ai/sdk', GEMINI: '@google/generative-ai' };

/** Provider review needs libraries the keyless commands do not, so they are installed separately. */
function requireProviderPackages(provider, resolve = require.resolve) {
  const missing = [SDKS[provider] ?? 'openai', 'typescript'].filter(name => {
    try { resolve(name); return false; } catch { return true; }
  });
  if (missing.length) throw new EngineError(`Reviewing with ${provider} needs one more install: npm install -g ${missing.join(' ')}\nReviewing with your coding agent needs nothing extra: pullpilot delegate review`);
}

function backendDist(env = process.env) {
  if (env.PULLPILOT_BACKEND_DIST) return env.PULLPILOT_BACKEND_DIST;
  const packaged = path.resolve(__dirname, '../dist/engine');
  if (fs.existsSync(path.join(packaged, 'services/ai/providers/base.provider.js'))) return packaged;
  return path.resolve(__dirname, '../../../apps/backend/dist');
}

/** Returns a require() bound to the compiled backend, or explains how to build it. */
function loadBackend(env = process.env) {
  const dist = backendDist(env);
  if (!fs.existsSync(path.join(dist, 'services/ai/providers/base.provider.js'))) {
    throw new EngineError(`Pull Pilot's review engine is missing. Reinstall the CLI package, or in a source checkout run: npm run cli:build (looked in ${dist})`);
  }
  return file => require(path.join(dist, file));
}

/** Model and Ollama settings are read by the backend at load time, so set them first. */
function applyProviderEnv(settings, env = process.env) {
  const modelVariable = MODEL_ENV[settings.provider];
  if (settings.model && modelVariable) env[modelVariable] = settings.model;
  if (settings.ollamaUrl) env.OLLAMA_BASE_URL = settings.ollamaUrl;
}

function createProvider(settings, backend, env = process.env) {
  if (!settings.provider) throw new EngineError('No AI provider set. For keyless review with your coding agent: pullpilot delegate review. For provider review: pullpilot config set provider CLAUDE (or OPENAI, GEMINI, GROK, GROQ, DEEPSEEK, OLLAMA)');
  if (settings.provider !== 'OLLAMA' && !settings.apiKey) {
    throw new EngineError(`No API key for ${settings.provider}. Run: pullpilot config set api_key - (then paste the key), or set PULLPILOT_API_KEY.`);
  }
  requireProviderPackages(settings.provider);
  applyProviderEnv(settings, env);
  const [file, className] = PROVIDER_MODULES[settings.provider];
  const Provider = backend(`services/ai/providers/${file}.provider.js`)[className];
  return new Provider(settings.apiKey || '');
}

/** Best-effort model label for output; the provider decides the real model. */
function modelLabel(settings, env = process.env) {
  if (settings.provider === 'OPENAI') return env.OPENAI_MODEL || settings.model || 'gpt-4o';
  const variable = MODEL_ENV[settings.provider];
  return (variable && env[variable]) || settings.model || 'provider default';
}

function severityRank(backend) {
  return backend('services/ai/finding-taxonomy.js').SEVERITY_RANK;
}

/**
 * Same pipeline as the server worker, minus GitHub delivery, dashboard rules and
 * repository context discovery: filter, security probes, grouped AI review, merge.
 * Learned conventions come from the working tree, so pass `discovery` from discovery.cjs.
 */
/**
 * Runs whichever registered linters are installed on this machine over the
 * changed files (read at the reviewed revision by `linters.readFile`).
 * Missing tools are reported as skipped; tools whose bundled config needs the
 * hosted runner image are reported as hosted-only. Unlike the hosted runner,
 * local runs have no network sandbox: they rely on each tool's offline flags.
 */
async function runLocalLinters({ backend, linters, aiprConfig, includedFiles, filteredDiff, env, signal, onProgress = () => {} }) {
  const { runLinters, disabledCoverage } = backend('services/linters/run-linters.js');
  const settings = backend('services/linters/settings.js');
  if (!settings.lintersEnabled(env)) return disabledCoverage('OPERATOR');
  const config = backend('services/config.service.js').resolveLintersConfig(aiprConfig);
  if (!config.enabled) return disabledCoverage('REPOSITORY');
  const { LINTER_TOOLS } = backend('services/linters/registry.js');
  const { isLinterCandidatePath, LINTER_LIMITS } = backend('services/linters/select.js');
  const files = new Map();
  for (const path of includedFiles.filter(p => isLinterCandidatePath(LINTER_TOOLS, p)).slice(0, LINTER_LIMITS.maxFiles)) {
    const content = await linters.readFile(path);
    if (typeof content === 'string') files.set(path, content);
  }
  onProgress('Running installed linters');
  const executor = linters.executor ?? backend('services/linters/executor.js').createLocalExecutor({ configDir: settings.linterConfigDir(env), baseEnv: env });
  return runLinters({ files, diff: filteredDiff, config, executor, mode: 'local', budgetMs: settings.linterBudgetMs(env), signal });
}

async function reviewDiff({ backend, provider, diff, aiprConfig, signal, env = process.env, onProgress = () => {}, investigationForGroup, discovery = null, linters }) {
  const { DiffFilterService } = backend('services/diff-filter.service.js');
  const { runSecurityProbes } = backend('services/security/run-probes.js');
  const { deduplicate } = backend('services/ai/finding-dedup.service.js');
  const { bindFindingAnchors } = backend('services/ai/review-anchors.js');
  const { assessRisk } = backend('services/security/risk-engine.js');
  const grouping = backend('services/review-groups.js');

  const { filteredDiff, ignoredFiles, includedFiles } = DiffFilterService.filterDiff(diff, aiprConfig);
  if (!filteredDiff.trim()) {
    return { findings: [], possible: [], risk: null, coverage: null, checks: [], ignoredFiles, includedFiles, failures: [] };
  }

  onProgress('Running security checks');
  // Semgrep needs whole files from a checkout service; local runs keep the diff-only probes.
  const scan = await runSecurityProbes({ ...aiprConfig.security, semgrep: false }, filteredDiff);
  const linterScan = linters ? await runLocalLinters({ backend, linters, aiprConfig, includedFiles, filteredDiff, env, signal, onProgress }) : null;

  const plan = grouping.planReviewGroups(filteredDiff, ignoredFiles);
  const resolvedRules = backend('services/review-rules/planner.js').resolveGroupRules(plan, aiprConfig, [], undefined, env);
  const { ruleReceipt } = backend('services/review-rules/resolver.js');
  let coverage = grouping.coverageForPlan(plan);
  const modelFindings = [];
  const possibleFindings = [];
  const failures = [];
  for (const [index, group] of plan.groups.entries()) {
    onProgress(`Reviewing ${group.paths.join(', ')} (${index + 1}/${plan.groups.length})`);
    try {
      const resolved = resolvedRules[group.id];
      const investigation = investigationForGroup?.(group.id);
      let report;
      const projectConventions = discovery?.rules.length
        ? backend('services/rule-discovery/index.js').formatConventions(discovery.rules, group.paths) : '';
      const found = await provider.analyzeCode(group.diff, resolved.ownerRules,
        grouping.contextForReviewGroup(undefined, group), { signal, reviewGuidance: resolved.guidance,
          ...(projectConventions ? { projectConventions } : {}),
          otherChanges: grouping.otherChangesForGroup(plan, group) || undefined,
          onFindingVerification: value => {
            coverage.findingVerifications = [...(coverage.findingVerifications || []), { ...value, groupId: group.id }];
          },
          onPossibleFindings: value => { possibleFindings.push(...value); },
          onAdditionalReview: value => {
            coverage.additionalReviews = [...(coverage.additionalReviews || []), { ...value, groupId: group.id }];
          },
          ...(investigation ? { investigation: { ...investigation, onComplete: value => {
            report = value;
            coverage.investigations = [...(coverage.investigations || []), { ...value, groupId: group.id }];
          } } } : {}) });
      await investigation?.beforeTurn();
      if (investigation && !report) throw new Error('The selected provider did not complete the investigation protocol.');
      modelFindings.push(...found);
      for (const file of coverage.files) if (file.groupId === group.id) file.status = 'REVIEWED';
    } catch (error) {
      if (signal?.aborted) throw error;
      failures.push({ paths: group.paths, message: error?.message || String(error) });
      for (const file of coverage.files) if (file.groupId === group.id) Object.assign(file, { status: 'FAILED', reason: error?.message });
    }
  }
  coverage = grouping.finishCoverage(coverage);

  const lintMerge = linterScan ? backend('services/linters/merge.js') : null;
  const base = [
    ...modelFindings.filter(finding => DiffFilterService.isSeverityMet(finding.priority, aiprConfig.min_severity)),
    ...scan.findings,
  ];
  const merged = deduplicate(bindFindingAnchors(lintMerge
    ? lintMerge.foldLinterFindings(base, lintMerge.applyLinterSeverityPolicy(linterScan.findings, aiprConfig.min_severity)) : base, filteredDiff));
  const { findings, report } = assessRisk(merged, { blockOnCriticalSecret: aiprConfig.security.block_on_critical_secret });
  const rank = severityRank(backend);
  // Undecided findings are listed apart: never merged, scored for risk, or counted as findings.
  const places = new Set(findings.map(finding => `${finding.filePath}:${finding.lineNumber}`));
  const possible = possibleFindings.filter(finding => DiffFilterService.isSeverityMet(finding.priority, aiprConfig.min_severity)
    && !places.has(`${finding.filePath}:${finding.lineNumber}`))
    .sort((a, b) => (rank[b.priority] ?? 0) - (rank[a.priority] ?? 0) || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber);
  findings.sort((a, b) => (rank[b.priority] ?? 0) - (rank[a.priority] ?? 0) || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber);
  return { findings, possible, risk: report, coverage, checks: scan.checks, ...(linterScan ? { linters: linterScan.coverage } : {}), ignoredFiles, includedFiles, failures,
    reviewRules: Object.values(resolvedRules).map(ruleReceipt), ...(discovery ? { ruleDiscovery: discovery.receipt } : {}) };
}

/** Reads the first rules file the server would read, with its parser and defaults. */
function loadRepoConfig(root, backend) {
  const { ConfigService, DEFAULT_AIPR_CONFIG, CONFIG_CANDIDATE_PATHS } = backend('services/config.service.js');
  for (const candidate of CONFIG_CANDIDATE_PATHS) {
    const file = path.join(root, candidate);
    if (fs.existsSync(file)) {
      const relative = path.relative(fs.realpathSync(root), fs.realpathSync(file));
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new EngineError('Rules file must stay inside the Git repository.');
      return { config: ConfigService.parseConfigYaml(fs.readFileSync(file, 'utf8')), source: candidate };
    }
  }
  return { config: { ...DEFAULT_AIPR_CONFIG }, source: null };
}

module.exports = { PROVIDER_MODULES, EngineError, backendDist, loadBackend, applyProviderEnv, createProvider, modelLabel, reviewDiff, runLocalLinters, loadRepoConfig, requireProviderPackages };
