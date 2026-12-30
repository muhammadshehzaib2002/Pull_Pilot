'use strict';

// Emit only the local CLI's runtime graph. Keep each module separate because
// bounded scanners load their own files in worker threads.
const fs = require('node:fs');
const path = require('node:path');
const { builtinModules, createRequire } = require('node:module');
const ts = require('typescript');
const { PROVIDER_MODULES } = require('../lib/engine.cjs');

const packageRoot = path.resolve(__dirname, '..');
const root = path.resolve(packageRoot, '../..');
const sourceRoot = path.join(root, 'apps/backend/src');
const outputRoot = path.join(packageRoot, 'dist/engine');
const manifest = require('../package.json');
const backendManifest = require(path.join(root, 'apps/backend/package.json'));
const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));
const external = new Set();
const emitted = new Set();
const entries = [
  ...Object.values(PROVIDER_MODULES).map(([name]) => `services/ai/providers/${name}.provider.ts`),
  'services/diff-filter.service.ts', 'services/config.service.ts',
  'services/review-groups.ts', 'services/ai/finding-dedup.service.ts',
  'services/ai/review-anchors.ts', 'services/security/run-probes.ts',
  'services/security/risk-engine.ts',
  'services/review-rules/planner.ts', 'services/rule-discovery/index.ts',
  'services/review-investigation-tools.ts',
  // Local linter runs: registry, parsers, executor and the review merge rules.
  'services/linters/run-linters.ts', 'services/linters/settings.ts', 'services/linters/merge.ts',
  // These are reached through runIsolatedProbe's deliberately bounded dispatch.
  'services/security/probes/sast.ts', 'services/security/probes/secrets.ts',
];

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}

function moduleName(specifier) {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
}

function emit(relative) {
  relative = path.normalize(relative);
  if (emitted.has(relative)) return;
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Source outside backend: ${relative}`);
  emitted.add(relative);
  const source = fs.readFileSync(path.join(sourceRoot, relative), 'utf8');
  const result = ts.transpileModule(source, { fileName: relative, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      esModuleInterop: true, resolveJsonModule: true, sourceMap: false },
  });
  const errors = (result.diagnostics || []).filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCurrentDirectory: () => root, getCanonicalFileName: file => file, getNewLine: () => '\n',
  }));
  const destination = path.join(outputRoot, relative.replace(/\.ts$/, '.js'));
  const javascript = result.outputText;
  const parsed = ts.createSourceFile(destination, javascript, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  walk(parsed, node => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'require' ||
        node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) return;
    const specifier = node.arguments[0].text;
    if (specifier.startsWith('.')) {
      const resolved = path.resolve(path.dirname(path.join(sourceRoot, relative)), specifier);
      const target = [resolved, `${resolved}.ts`, path.join(resolved, 'index.ts')]
        .find(file => fs.existsSync(file) && fs.statSync(file).isFile());
      if (!target || !target.endsWith('.ts')) throw new Error(`Unsupported local module: ${relative}: ${specifier}`);
      emit(path.relative(sourceRoot, target));
    } else if (!builtins.has(specifier)) {
      external.add(moduleName(specifier));
    }
  });
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, javascript);
  // Ship corresponding source and its license along with compiled modules.
  fs.writeFileSync(path.join(outputRoot, relative), source);
}

// outputRoot is a fixed directory within this package, never user input.
if (path.dirname(outputRoot) !== path.join(packageRoot, 'dist')) throw new Error('Unexpected build destination');
fs.rmSync(outputRoot, { recursive: true, force: true });
for (const entry of entries) emit(entry);
// TypeScript is also resolved dynamically by development scanner code.
external.add('typescript');
for (const name of external) {
  // Provider SDKs and TypeScript are optional peers: only `pullpilot review` needs them.
  const range = manifest.dependencies?.[name] ?? manifest.peerDependencies?.[name];
  if (!range) throw new Error(`Declare CLI runtime dependency: ${name}`);
  if (range !== backendManifest.dependencies[name]) {
    throw new Error(`CLI dependency ${name} must match the backend version range`);
  }
  createRequire(path.join(packageRoot, 'package.json')).resolve(name);
}
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(packageRoot, 'LICENSE'));
const agentAssets = path.join(packageRoot, 'dist/agent-assets');
// Fixed package-owned output. Ship the maintained skills without requiring a clone.
fs.mkdirSync(agentAssets, { recursive: true });
fs.cpSync(path.join(root, 'plugins/pull-pilot/skills'), path.join(agentAssets, 'skills'), { recursive: true });
fs.cpSync(path.join(root, 'plugins/pull-pilot/rules'), path.join(agentAssets, 'rules'), { recursive: true });
// Bundled linter configs, found by services/linters/settings.js at dist/linters/configs.
fs.rmSync(path.join(packageRoot, 'dist/linters'), { recursive: true, force: true });
fs.cpSync(path.join(root, 'apps/backend/linters/configs'), path.join(packageRoot, 'dist/linters/configs'), { recursive: true });
fs.writeFileSync(path.join(outputRoot, 'build.json'), JSON.stringify({
  version: manifest.version, compilerVersion: ts.version,
  modules: [...emitted].sort().map(file => file.split(path.sep).join('/')),
  dependencies: [...external].sort(),
}, null, 2) + '\n');
console.error(`Built standalone CLI engine: ${emitted.size} modules, ${external.size} runtime dependencies.`);
