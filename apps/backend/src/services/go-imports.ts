import { posix } from 'node:path';
import { sourceTokens } from './source-tokens';
import type { Resolution, SourceImports } from './language-imports';

// Resolve package imports through one inventory lookup, rather than scanning
// the complete repository again for every import in every indexed source file.
const inventories = new WeakMap<Map<string, string>, Map<string, string[]>>();
function packageInventory(index: Map<string, string>): Map<string, string[]> {
  let result = inventories.get(index);
  if (!result) {
    result = new Map();
    for (const file of index.keys()) if (file.endsWith('.go')) {
      const dir = posix.dirname(file); const files = result.get(dir) ?? [];
      files.push(file); result.set(dir, files);
    }
    inventories.set(index, result);
  }
  return result;
}

export function inspectGoImports(source: string): SourceImports {
  const lexed = sourceTokens(source); const { tokens } = lexed; const specifiers: string[] = [];
  let packageName: string | undefined;
  let unsupported = lexed.unsupported || /^\s*\/\/(?:go:build|\s*\+build)\b/m.test(source);
  for (let i = 0, depth = 0; i < tokens.length; i++) {
    const token = tokens[i]; if (token.literal) continue;
    if (token.value === '{') depth++; if (token.value === '}') depth--;
    if (depth || !['package', 'import'].includes(token.value)) continue;
    if (token.value === 'package') { packageName = tokens[i + 1]?.value; continue; }
    const block = tokens[i + 1]?.value === '(';
    for (let j = i + 1; j < tokens.length; j++) {
      const next = tokens[j];
      if (!next.literal && (next.value === ')' || !block && ['\n', ';'].includes(next.value))) break;
      if (!next.literal) { if (next.value === '.') unsupported = true; continue; }
      if (next.value === 'C') { unsupported = true; continue; }
      if (!next.value || /[\\\s]/.test(next.value) || next.value.split('/').some(p => !p || p === '.' || p === '..')) { unsupported = true; continue; }
      specifiers.push(next.value);
    }
  }
  return { specifiers: [...new Set(specifiers)], barrel: false, unsupported, ...(packageName ? { packageName } : {}) };
}

export function inspectGoModule(source: string): SourceImports {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const matches = [...code.matchAll(/^\s*module[\t ]+(?:"([^"\n]+)"|([^\s"]+))[\t ]*$/gm)];
  const moduleName = matches.length === 1 ? matches[0][1] ?? matches[0][2] : undefined;
  const valid = moduleName && !/[\\\s]/.test(moduleName) && moduleName.split('/').every(p => p && p !== '.' && p !== '..');
  return { specifiers: [], barrel: false, unsupported: !valid || /^\s*replace\b/m.test(code), ...(valid ? { moduleName } : {}) };
}

export function nearestGoModule(path: string, index: Map<string, string>): string | undefined {
  for (let dir = posix.dirname(path);; dir = posix.dirname(dir)) {
    const candidate = dir === '.' ? 'go.mod' : dir + '/go.mod';
    if (index.has(candidate)) return candidate;
    if (dir === '.') return undefined;
  }
}

export function resolveGoImport(specifier: string, path: string, index: Map<string, string>, parsed?: Map<string, SourceImports>): Resolution {
  const manifest = nearestGoModule(path, index); const name = manifest && parsed?.get(manifest)?.moduleName;
  if (!manifest || !name) return { paths: [], unsupported: true };
  if (specifier !== name && !specifier.startsWith(name + '/')) return { paths: [], unsupported: false };
  const suffix = specifier.slice(name.length).replace(/^\//, '');
  if (suffix.split('/').some(p => p === '..' || p === '.') || specifier.includes('\\')) return { paths: [], unsupported: true };
  const targetDir = posix.join(posix.dirname(manifest), suffix);
  const files = (packageInventory(index).get(targetDir) ?? []).filter(file => !file.endsWith('_test.go')
    && nearestGoModule(file, index) === manifest);
  const packages = new Set(files.map(file => parsed?.get(file)?.packageName).filter(Boolean));
  // Build-tag variants are context only; their active platform is not inferred.
  const paths = files.filter(file => parsed?.get(file)?.packageName && !parsed.get(file)?.unsupported);
  if (packages.size > 1) return { paths: [], unsupported: true };
  return { paths, unsupported: !files.length || paths.length !== files.length };
}

export function goPackagePeers(path: string, index: Map<string, string>, parsed: Map<string, SourceImports>): string[] {
  const name = parsed.get(path)?.packageName;
  if (!name || !path.endsWith('.go')) return [];
  return (packageInventory(index).get(posix.dirname(path)) ?? []).filter(file => file !== path
    && parsed.get(file)?.packageName === name
    && !parsed.get(file)?.unsupported && (path.endsWith('_test.go') || !file.endsWith('_test.go')));
}
