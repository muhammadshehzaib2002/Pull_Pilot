import { posix } from 'node:path';
import { inspectImports } from './import-extraction';
import { resolveImportSpecifier, type PathAliases } from './import-graph.service';

export interface SourceImports { specifiers: string[]; unsupported: boolean; barrel: boolean }
export interface ImportBundle extends SourceImports { variants?: Record<string, SourceImports> }
export interface Resolution { paths: string[]; unsupported: boolean }
const extension = (path: string) => posix.extname(path).toLowerCase();
export const contextLanguage = (path: string) => ['.py', '.pyi'].includes(extension(path)) ? 'python' : 'javascript';

/** Mask Python comments and strings without changing line boundaries. */
function pythonCode(source: string): string {
  let result = '';
  for (let i = 0; i < source.length;) {
    if (source[i] === '#') {
      const end = source.indexOf('\n', i); const stop = end < 0 ? source.length : end;
      result += ' '.repeat(stop - i); i = stop;
    } else if (source[i] === '"' || source[i] === "'") {
      const quote = source[i]; const marker = source.startsWith(quote.repeat(3), i) ? quote.repeat(3) : quote;
      const start = i; i += marker.length;
      while (i < source.length && !source.startsWith(marker, i)) { i += source[i] === '\\' ? 2 : 1; }
      i = Math.min(source.length, i + marker.length);
      result += source.slice(start, i).replace(/[^\n]/g, ' ');
    } else result += source[i++];
  }
  return result;
}

export function inspectPythonImports(source: string): SourceImports {
  const code = pythonCode(source).replace(/\\\r?\n/g, ' ');
  const specifiers = new Set<string>();
  let unsupported = /\b(?:__import__|import_module)\s*\(/.test(code) || /;\s*(?:from|import)\b/.test(code);
  for (const match of code.matchAll(/^[\t ]*(?:from[\t ]+([.\w]+)[\t ]+import[\t ]+(\([^)]*\)|[^\n;]+)|import[\t ]+([^\n;]+))/gm)) {
    const names = (match[2] ?? match[3]).replace(/[()]/g, '').split(',').map(value => value.trim()).filter(Boolean);
    for (const name of names) {
      const parsed = /^([\w.]+|\*)(?:\s+as\s+\w+)?$/.exec(name);
      if (!parsed) { unsupported = true; continue; }
      if (parsed[1] === '*') unsupported = true;
      specifiers.add(match[1] ? `from|${match[1]}|${parsed[1]}` : parsed[1]);
    }
  }
  return { specifiers: [...specifiers], unsupported, barrel: false };
}

/** Cache a language-independent bundle: equal blobs can have different suffixes. */
export function inspectImportBundle(source: string, barrel: boolean): ImportBundle {
  return { ...inspectImports(source), barrel, variants: { python: inspectPythonImports(source) } };
}
export function importsForPath(bundle: ImportBundle, path: string): SourceImports | undefined {
  const language = contextLanguage(path);
  const value = language === 'javascript' ? bundle : bundle.variants?.[language];
  return value && Array.isArray(value.specifiers) && value.specifiers.every(s => typeof s === 'string')
    && typeof value.unsupported === 'boolean' && typeof value.barrel === 'boolean' ? value : undefined;
}
export function inspectFileImports(source: string, path: string): SourceImports {
  return contextLanguage(path) === 'python' ? inspectPythonImports(source) : { ...inspectImports(source), barrel: false };
}

function safeJoin(root: string, value: string): string | null {
  const path = posix.normalize(posix.join(root, value));
  return path === '..' || path.startsWith('../') || path.startsWith('/') ? null : path.replace(/^\.\//, '');
}
function pythonModule(base: string, index: Map<string, string>): string | undefined {
  return [base + '.py', base + '.pyi', base + '/__init__.py', base + '/__init__.pyi'].find(path => index.has(path));
}
function pythonRoots(path: string): string[] {
  const parts = path.split('/'); const src = parts.lastIndexOf('src');
  if (src >= 0) return [...new Set([parts.slice(0, src + 1).join('/'), parts.slice(0, src).join('/')])];
  if (['apps', 'packages'].includes(parts[0]) && parts.length > 2) return [parts.slice(0, 2).join('/')];
  return ['', 'src'];
}
function resolvePython(specifier: string, path: string, index: Map<string, string>): Resolution {
  const [tag, module, member] = specifier.startsWith('from|') ? specifier.split('|') : ['', specifier, ''];
  const relative = /^\.+/.exec(module)?.[0].length ?? 0;
  let roots = pythonRoots(path);
  if (relative) {
    let base = posix.dirname(path);
    // Relative imports require a package, not a standalone top-level script.
    if (!['/__init__.py', '/__init__.pyi'].some(suffix => index.has(base + suffix))) return { paths: [], unsupported: true };
    for (let level = 1; level < relative; level++) {
      if (base === '.' || !base.includes('/')) return { paths: [], unsupported: true };
      base = posix.dirname(base);
      if (!index.has(base + '/__init__.py') && !index.has(base + '/__init__.pyi')) return { paths: [], unsupported: true };
    }
    roots = [base];
  }
  const modulePath = module.slice(relative).replace(/\./g, '/');
  const matches: string[][] = [];
  for (const root of roots) {
    const base = safeJoin(root, modulePath); if (base === null) continue;
    const target = pythonModule(base, index);
    const paths = target ? [target] : [];
    if (tag && member !== '*' && (!target || /\/__init__\.pyi?$/.test(target))) {
      const child = pythonModule(base + '/' + member, index); if (child) paths.push(child);
    }
    if (!paths.length) continue;
    // Importing a child also initializes its concrete parent packages.
    let parent = posix.dirname(base);
    while (parent !== '.' && parent && parent !== root && parent.startsWith(root ? root + '/' : '')) {
      const init = [parent + '/__init__.py', parent + '/__init__.pyi'].find(item => index.has(item));
      if (init) paths.push(init);
      parent = posix.dirname(parent);
    }
    matches.push([...new Set(paths)]);
  }
  const unique = [...new Map(matches.map(paths => [JSON.stringify([...paths].sort()), paths])).values()];
  if (unique.length > 1) return { paths: [], unsupported: true };
  return { paths: unique[0] ?? [], unsupported: Boolean(relative && !unique.length) };
}

export function resolveContextImport(specifier: string, path: string, index: Map<string, string>, aliases: PathAliases | null = null): Resolution {
  if (contextLanguage(path) === 'python') return resolvePython(specifier, path, index);
  const target = resolveImportSpecifier(specifier, path, index, aliases);
  const expected = specifier.startsWith('.') && !/\.(?:css|scss|json|svg|png)$/.test(specifier) || specifier.startsWith('@/');
  return { paths: target ? [target] : [], unsupported: !target && expected };
}
