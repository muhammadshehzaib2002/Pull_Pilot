import { createHash } from 'node:crypto';
import ts from 'typescript';
import type { FileFacts, ImportBinding, LanguageExtractor, ReExport, SymbolDef, UseSite } from './types';

const MAX_DEFS = 2000;
const MAX_USES = 6000;

const kindOf = (path: string) => /\.tsx$/i.test(path) ? ts.ScriptKind.TSX : /\.jsx$/i.test(path) ? ts.ScriptKind.JSX
  : /\.(js|mjs|cjs)$/i.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS;

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(modifier => modifier.kind === kind);

const isFunctionLike = (node: ts.Node | undefined): node is ts.ArrowFunction | ts.FunctionExpression =>
  !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

/** Syntax-only extraction with the TypeScript parser: no program, no type checking, no file system. */
function extract(path: string, source: string): FileFacts {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, kindOf(path));
  const facts: FileFacts = { defs: [], uses: [], bindings: [], reExports: [], exportedNames: [], truncated: false };
  const lineOf = (pos: number) => file.getLineAndCharacterOfPosition(pos).line + 1;
  const stack: string[] = [];

  const define = (name: string, kind: SymbolDef['kind'], node: ts.Node, exported: boolean, isDefault: boolean, qualified = name) => {
    if (facts.defs.length >= MAX_DEFS) { facts.truncated = true; return; }
    const body = node.getText(file).replace(/\s+/g, '');
    facts.defs.push({ name, qualifiedName: qualified, kind, line: lineOf(node.getStart(file)), endLine: lineOf(node.getEnd()),
      exported, isDefault, bodyHash: createHash('sha1').update(body).digest('hex').slice(0, 16),
      bodyLines: lineOf(node.getEnd()) - lineOf(node.getStart(file)) + 1 });
  };
  const use = (name: string, node: ts.Node, call: boolean, receiver?: string) => {
    if (facts.uses.length >= MAX_USES) { facts.truncated = true; return; }
    facts.uses.push({ name, line: lineOf(node.getStart(file)), call, ...(receiver ? { receiver } : {}),
      ...(stack.length ? { enclosing: stack[stack.length - 1] } : {}) });
  };
  const receiverText = (expression: ts.Expression) =>
    ts.isIdentifier(expression) ? expression.text : expression.kind === ts.SyntaxKind.ThisKeyword ? 'this' : undefined;
  const specifierOf = (node: ts.Node | undefined) => node && ts.isStringLiteralLike(node) ? node.text : undefined;

  const visit = (node: ts.Node, className?: string): void => {
    if (ts.isImportDeclaration(node)) {
      const specifier = specifierOf(node.moduleSpecifier);
      const clause = node.importClause;
      if (specifier && clause) {
        if (clause.name) facts.bindings.push({ local: clause.name.text, imported: 'default', specifier, namespace: false });
        const named = clause.namedBindings;
        if (named && ts.isNamespaceImport(named)) facts.bindings.push({ local: named.name.text, imported: '*', specifier, namespace: true });
        else if (named) for (const element of named.elements) {
          facts.bindings.push({ local: element.name.text, imported: (element.propertyName ?? element.name).text, specifier, namespace: false });
        }
      }
      return;
    }
    if (ts.isExportDeclaration(node)) {
      const specifier = specifierOf(node.moduleSpecifier);
      if (specifier) {
        const clause = node.exportClause;
        facts.reExports.push({ specifier, names: clause && ts.isNamedExports(clause) ? clause.elements.map(element => (element.propertyName ?? element.name).text) : '*' });
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) facts.exportedNames.push((element.propertyName ?? element.name).text);
      }
      return;
    }
    if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) {
      facts.exportedNames.push(node.expression.text);
      use(node.expression.text, node.expression, false);
      return;
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      define(node.name.text, 'function', node, hasModifier(node, ts.SyntaxKind.ExportKeyword), hasModifier(node, ts.SyntaxKind.DefaultKeyword));
      return enter(node, node.name.text);
    }
    if (ts.isClassDeclaration(node) && node.name) {
      const name = node.name.text;
      define(name, 'class', node, hasModifier(node, ts.SyntaxKind.ExportKeyword), hasModifier(node, ts.SyntaxKind.DefaultKeyword));
      node.members.forEach(member => visit(member, name));
      return;
    }
    if ((ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) && className && ts.isIdentifier(node.name)) {
      define(node.name.text, 'method', node, false, false, `${className}.${node.name.text}`);
      return enter(node, `${className}.${node.name.text}`);
    }
    if (ts.isPropertyDeclaration(node) && className && ts.isIdentifier(node.name) && isFunctionLike(node.initializer)) {
      define(node.name.text, 'method', node, false, false, `${className}.${node.name.text}`);
      return enter(node.initializer, `${className}.${node.name.text}`);
    }
    if (ts.isVariableStatement(node)) {
      const exported = hasModifier(node, ts.SyntaxKind.ExportKeyword);
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && isFunctionLike(declaration.initializer)) {
          define(declaration.name.text, 'function', declaration, exported, false);
          enter(declaration.initializer, declaration.name.text);
        } else visit(declaration);
      }
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression;
      if (ts.isCallExpression(node) && ts.isIdentifier(callee) && callee.text === 'require') {
        const specifier = specifierOf(node.arguments[0]);
        const parent = node.parent;
        if (specifier && ts.isVariableDeclaration(parent)) {
          if (ts.isIdentifier(parent.name)) facts.bindings.push({ local: parent.name.text, imported: '*', specifier, namespace: true });
          else if (ts.isObjectBindingPattern(parent.name)) for (const element of parent.name.elements) {
            if (ts.isIdentifier(element.name)) facts.bindings.push({ local: element.name.text,
              imported: element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text, specifier, namespace: false });
          }
        }
      }
      if (ts.isIdentifier(callee)) use(callee.text, callee, true);
      else if (ts.isPropertyAccessExpression(callee)) {
        use(callee.name.text, callee.name, true, receiverText(callee.expression));
        visit(callee.expression, className);
      } else visit(callee, className);
      node.arguments?.forEach(argument => visit(argument, className));
      return;
    }
    if (ts.isPropertyAccessExpression(node)) {
      use(node.name.text, node.name, false, receiverText(node.expression));
      return visit(node.expression, className);
    }
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      // A name that is being declared (function, class, parameter, key, label) is not a use of that name.
      const declaring = !!parent && !ts.isShorthandPropertyAssignment(parent) && 'name' in parent && (parent as { name?: ts.Node }).name === node;
      if (!declaring) use(node.text, node, false);
      return;
    }
    if (ts.isTypeNode(node) || ts.isImportEqualsDeclaration(node)) return;
    ts.forEachChild(node, child => visit(child, className));
  };
  const enter = (node: ts.Node, name: string) => {
    stack.push(name);
    ts.forEachChild(node, child => visit(child));
    stack.pop();
  };

  ts.forEachChild(file, child => visit(child));
  const listed = new Set(facts.exportedNames);
  for (const def of facts.defs) if (listed.has(def.name)) def.exported = true;
  return facts;
}

export const typescriptExtractor: LanguageExtractor = {
  id: 'typescript', version: 1,
  extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
  extract,
};

export type { ImportBinding, ReExport, UseSite };
