import { sourceTokens } from './source-tokens';
import type { Resolution, SourceImports } from './language-imports';

const identifier = /^[A-Za-z_$][\w$]*$/;
export function inspectJvmImports(source: string, kotlin: boolean): SourceImports {
  const { tokens, unsupported: lexical } = sourceTokens(source);
  const specifiers: string[] = [], declarations: string[] = [];
  let packageName = '', unsupported = lexical || /\\u[0-9a-fA-F]{4}/.test(source);
  for (let i = 0, depth = 0; i < tokens.length; i++) {
    const token = tokens[i]; if (token.literal) continue;
    if (token.value === '{') depth++; if (token.value === '}') depth--;
    if (depth !== 0) continue;
    if (['package', 'import'].includes(token.value)) {
      const declaration = token.value; const parts: string[] = [];
      let j = i + 1;
      if (declaration === 'import' && tokens[j]?.value === 'static') j++;
      while (j < tokens.length && ![';', '\n'].includes(tokens[j].value)) {
        if (kotlin && tokens[j].value === 'as') break;
        if (tokens[j].literal) { unsupported = true; parts.push('?'); } else parts.push(tokens[j].value);
        j++;
      }
      const name = parts.join('');
      if (parts.every((part, n) => n % 2 ? part === '.' : identifier.test(part)) && parts.length % 2 === 1
        && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(name)) {
        if (declaration === 'package') packageName = name;
        else specifiers.push(name);
      } else unsupported = true;
      i = j - 1; continue;
    }
    const type = ['class', 'interface', 'enum', 'record', 'object', 'typealias'].includes(token.value);
    const member = kotlin && ['fun', 'val', 'var'].includes(token.value);
    if ((type || member) && !(token.value === 'enum' && tokens[i + 1]?.value === 'class')) {
      const next = tokens[i + 1];
      if (next && !next.literal && identifier.test(next.value)) {
        // Receiver/generic functions need symbol resolution beyond this adapter.
        if (member && ['.', '<'].includes(tokens[i + 2]?.value)) unsupported = true;
        else declarations.push(next.value);
      } else if (token.value !== 'object') unsupported = true;
    }
  }
  if (/\b(?:forName|loadClass)\s*\(/.test(tokens.filter(t => !t.literal).map(t => t.value).join(' '))) unsupported = true;
  return { specifiers: [...new Set(specifiers)], declarations: [...new Set(declarations)], packageName, unsupported, barrel: false };
}

/** Restrict lookup to explicit conventional roots, never an inferred classpath. */
export function jvmRoot(path: string): { project: string; root: string; test: boolean } | undefined {
  const match = /^(.*?)(src\/(?:main|test)\/(?:java|kotlin)|src\/(?:java|kotlin)|src)\//.exec(path);
  if (!match) return undefined;
  return { project: match[1], root: match[1] + match[2], test: match[2].includes('/test/') };
}
const jvm = (path: string) => /\.(?:java|kt)$/.test(path);
interface JvmInventory { parsed: Map<string, SourceImports>; symbols: Map<string, string[]>; packages: Map<string, string[]> }
const inventories = new WeakMap<Map<string, string>, JvmInventory>();
function inventory(index: Map<string, string>, parsed: Map<string, SourceImports>): JvmInventory {
  const previous = inventories.get(index); if (previous?.parsed === parsed) return previous;
  const result: JvmInventory = { parsed, symbols: new Map(), packages: new Map() };
  const add = (map: Map<string, string[]>, name: string, file: string) => {
    const paths = map.get(name) ?? []; paths.push(file); map.set(name, paths);
  };
  for (const file of index.keys()) {
    if (!jvm(file)) continue;
    const data = parsed.get(file); if (data?.packageName === undefined) continue;
    add(result.packages, data.packageName, file);
    for (const name of data.declarations ?? []) add(result.symbols, (data.packageName ? data.packageName + '.' : '') + name, file);
  }
  inventories.set(index, result); return result;
}
function visible(from: string, to: string): boolean {
  const a = jvmRoot(from), b = jvmRoot(to);
  return Boolean(a && b && a.project === b.project && (a.test || !b.test));
}

export function resolveJvmImport(specifier: string, path: string, index: Map<string, string>, parsed?: Map<string, SourceImports>): Resolution {
  if (!jvmRoot(path) || !parsed) return { paths: [], unsupported: true };
  const lookup = inventory(index, parsed);
  // A static/nested member can be explained by its declaring top-level type.
  for (let name = specifier; name.includes('.'); name = name.slice(0, name.lastIndexOf('.'))) {
    const paths = (lookup.symbols.get(name) ?? []).filter(file => visible(path, file));
    if (paths.length) return { paths: paths.length === 1 ? paths : [], unsupported: paths.length > 1 };
  }
  // An unresolved symbol in a known local package is not assumed external.
  for (let name = specifier; name.includes('.');) {
    name = name.slice(0, name.lastIndexOf('.'));
    if ((lookup.packages.get(name) ?? []).some(file => visible(path, file))) return { paths: [], unsupported: true };
  }
  return { paths: [], unsupported: false };
}

export function jvmPackagePeers(path: string, index: Map<string, string>, parsed: Map<string, SourceImports>): string[] {
  const data = parsed.get(path);
  if (!jvm(path) || data?.packageName === undefined || !jvmRoot(path)) return [];
  return (inventory(index, parsed).packages.get(data.packageName) ?? []).filter(file => file !== path && visible(path, file));
}
