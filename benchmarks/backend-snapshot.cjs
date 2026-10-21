// Compile a committed baseline locally using the installed compiler/SDK lock.
// No checkout mutation, dependency installation, environment loading or AI calls.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sha } = require('./lib.cjs');
const root = path.resolve(__dirname, '..');
function readGit(commit, file) { return execFileSync('git', ['show', `${commit}:${file}`], { cwd: root, maxBuffer: 16 * 1024 * 1024 }); }
function createSnapshot(commit, destination) {
  const pinned = execFileSync('git', ['rev-parse', '--verify', `${commit}^{commit}`], { cwd: root, encoding: 'utf8' }).trim();
  const output = path.resolve(destination);
  if (fs.existsSync(output)) throw new Error('Snapshot destination already exists');
  const ts = require(require.resolve('typescript', { paths: [path.join(root, 'apps/backend')] }));
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', pinned, 'apps/backend/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n')
    .filter(file => !/\.(test|spec)\.ts$/.test(file) && !file.includes('/test-utils/') && /\.(ts|json)$/.test(file));
  const sources = [], compiled = [];
  for (const file of names) {
    const source = readGit(pinned, file);
    const relative = file.slice('apps/backend/src/'.length);
    const filename = relative.replace(/\.ts$/, '.js');
    const target = path.resolve(output, 'dist', filename);
    if (!target.startsWith(path.join(output, 'dist') + path.sep)) throw new Error('Unsafe snapshot path');
    let content = source;
    if (file.endsWith('.ts')) {
      const result = ts.transpileModule(source.toString('utf8'), { fileName: file, reportDiagnostics: true,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
      if (result.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) throw new Error('Snapshot transpilation failed');
      content = Buffer.from(result.outputText);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content);
    sources.push([relative, sha(source)]); compiled.push([filename, sha(content)]);
  }
  const manifest = { schemaVersion: 1, gitCommit: pinned, compilerVersion: ts.version,
    implementationSha256: sha(sources), lockfileSha256: sha(readGit(pinned, 'package-lock.json')),
    note: 'Source hashes use Git blob bytes; installed SDKs must use this same committed lockfile. Not a production deployment build.', compiled };
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
function validateSnapshot(directory) {
  const base = path.resolve(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(base, 'manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || !/^[a-f0-9]{40}$/.test(manifest.gitCommit) || !Array.isArray(manifest.compiled) || !manifest.compiled.length) throw new Error('Invalid snapshot manifest');
  for (const [name, digest] of manifest.compiled) {
    const file = path.resolve(base, 'dist', name);
    if (!file.startsWith(path.join(base, 'dist') + path.sep) || sha(fs.readFileSync(file)) !== digest) throw new Error('Snapshot compiled content mismatch');
  }
  // The worktree lock may use CRLF. Compare semantic JSON, not host line endings.
  // Compiled integrity is checked first; either mismatch still rejects the run.
  const originalLock = JSON.parse(readGit(manifest.gitCommit, 'package-lock.json'));
  if (sha(originalLock) !== sha(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')))) throw new Error('Snapshot SDK lock differs from installed workspace lock');
  return { base: path.join(base, 'dist'), manifest };
}
if (require.main === module) {
  try {
    if (!process.argv[2] || !process.argv[3]) throw new Error('Expected commit and fresh output directory');
    const result = createSnapshot(process.argv[2], process.argv[3]);
    console.log(JSON.stringify({ commit: result.gitCommit, modules: result.compiled.length, compiler: result.compilerVersion }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { createSnapshot, validateSnapshot };
