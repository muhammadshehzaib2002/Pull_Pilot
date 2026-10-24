import { describe, expect, it } from 'vitest';
import { inspectFileImports, inspectImportBundle, importsForPath, resolveContextImport } from './language-imports';
import { buildFileIndex } from './import-graph.service';
import { selectContextFiles } from './context-retrieval.service';

describe('Python context imports', () => {
  it('extracts aliases, multiple imports, relative and multiline from imports', () => {
    const parsed = inspectFileImports('import os, app.payment as p\nfrom . import payment\nfrom app.types import (\n User as U,\n Result,\n)\n', 'app/main.py');
    expect(parsed.specifiers).toEqual(['os', 'app.payment', 'from|.|payment', 'from|app.types|User', 'from|app.types|Result']);
    expect(parsed.unsupported).toBe(false);
  });
  it('ignores comments and multiline strings and discloses computed or wildcard loading', () => {
    expect(inspectFileImports('# import secret\ntext = """\nimport fake\n"""\nimport real', 'a.py').specifiers).toEqual(['real']);
    expect(inspectFileImports('importlib.import_module(name)\nfrom app import *', 'a.py').unsupported).toBe(true);
  });
  it('finds modules and package initialization in conventional src layouts', () => {
    const index = buildFileIndex(['src/app/__init__.py', 'src/app/pay.py', 'src/app/main.py']);
    expect(resolveContextImport('app.pay', 'src/app/main.py', index).paths).toEqual(['src/app/pay.py', 'src/app/__init__.py']);
    expect(resolveContextImport('from|.|pay', 'src/app/main.py', index).paths).toEqual(['src/app/__init__.py', 'src/app/pay.py']);
    expect(resolveContextImport('from|app.pay|run', 'src/app/main.py', index).paths).toContain('src/app/pay.py');
  });
  it('does not guess absolute roots or resolve relative imports outside packages', () => {
    const index = buildFileIndex(['app/pay.py', 'src/app/pay.py', 'src/app/main.py']);
    expect(resolveContextImport('app.pay', 'src/app/main.py', index)).toEqual({ paths: [], unsupported: true });
    expect(resolveContextImport('from|..|secret', 'main.py', index).unsupported).toBe(true);
    expect(resolveContextImport('requests', 'src/app/main.py', index).paths).toEqual([]);
  });
  it('does not cross monorepo project boundaries or resolve JS imports to Python files', () => {
    const index = buildFileIndex(['apps/api/src/pkg/pay.py', 'apps/other/src/pkg/pay.py', 'a.py']);
    expect(resolveContextImport('pkg.pay', 'apps/api/src/pkg/main.py', index).paths).toEqual(['apps/api/src/pkg/pay.py']);
    expect(resolveContextImport('./a', 'main.ts', index).paths).toEqual([]);
  });
  it('selects actual Python callers and dependencies in both directions', () => {
    const contents = new Map([
      ['src/app/__init__.py', ''], ['src/app/pay.py', 'from app.store import save'],
      ['src/app/store.py', 'def save(): pass'], ['src/routes.py', 'from app.pay import pay'],
      ['src/unrelated.py', 'import os'],
    ]);
    const result = selectContextFiles({ changedPaths: ['src/app/pay.py'], contents, allPaths: [...contents.keys()], aliases: null, maxHops: 1, maxFiles: 6 });
    expect(result.candidates.map(file => file.path)).toEqual(expect.arrayContaining(['src/routes.py', 'src/app/store.py']));
    expect(result.candidates.map(file => file.path)).not.toContain('src/unrelated.py');
  });
  it('stores separate interpretations of the same blob and rejects corrupt variants', () => {
    const bundle = inspectImportBundle('import app.payment', false);
    expect(importsForPath(bundle, 'main.py')?.specifiers).toEqual(['app.payment']);
    expect(importsForPath(bundle, 'main.ts')?.specifiers).toEqual([]);
    expect(importsForPath({ ...bundle, variants: { python: { specifiers: null } as never } }, 'a.py')).toBeUndefined();
  });
});

describe('Go context imports', () => {
  const sources = new Map([
    ['go.mod', 'module example.com/shop\n\ngo 1.23\n'],
    ['payment/pay.go', 'package payment\nfunc Pay() {}'],
    ['payment/store.go', 'package payment\nfunc Save() {}'],
    ['payment/pay_test.go', 'package payment\nfunc TestPay() {}'],
    ['routes/main.go', 'package routes\nimport p "example.com/shop/payment"\nfunc Run() { p.Pay() }'],
    ['nested/go.mod', 'module example.com/other'],
    ['nested/main.go', 'package main\nimport "example.com/shop/payment"'],
  ]);
  const index = buildFileIndex([...sources.keys()]);
  const parsed = new Map([...sources].map(([path, content]) => [path, inspectFileImports(content, path)]));
  it('extracts import blocks and aliases without reading comments or strings', () => {
    const result = inspectFileImports('package p\n// import "fake"\nimport (\n f "fmt"\n _ `net/http/pprof`\n)\nvar s = `import "nope"`', 'a.go');
    expect(result.specifiers).toEqual(['fmt', 'net/http/pprof']);
    expect(result.packageName).toBe('p');
    expect(result.unsupported).toBe(false);
  });
  it('resolves all production files of a package using the nearest pinned module', () => {
    expect(resolveContextImport('example.com/shop/payment', 'routes/main.go', index, null, parsed)).toEqual({ paths: ['payment/pay.go', 'payment/store.go'], unsupported: false });
    expect(resolveContextImport('example.com/shop/payment', 'nested/main.go', index, null, parsed).paths).toEqual([]);
    expect(resolveContextImport('fmt', 'routes/main.go', index, null, parsed).paths).toEqual([]);
    expect(resolveContextImport('example.com/shop/payment', 'routes/main.go', index, null, new Map()).unsupported).toBe(true);
  });
  it('selects callers and labels implicit package neighbours without claiming usage', () => {
    const result = selectContextFiles({ changedPaths: ['payment/pay.go'], contents: sources, indexedImports: parsed, allPaths: [...sources.keys()], aliases: null, maxHops: 1, maxFiles: 10 });
    expect(result.candidates.find(file => file.path === 'routes/main.go')?.relation).toBe('CALLER');
    expect(result.candidates.find(file => file.path === 'payment/store.go')).toMatchObject({ relation: 'PACKAGE', reasons: ['same language package (usage not verified)'] });
    expect(result.candidates.map(file => file.path)).not.toContain('nested/main.go');
  });
  it('discloses build constraints, cgo, dot imports and replacement directives', () => {
    expect(inspectFileImports('package p', 'a_linux_amd64.go').unsupported).toBe(true);
    for (const source of ['//go:build linux\npackage p', 'package p\nimport "C"', 'package p\nimport . "fmt"']) expect(inspectFileImports(source, 'a.go').unsupported).toBe(true);
    expect(inspectFileImports('module example.com/p\nreplace example.com/dep => ../dep', 'go.mod').unsupported).toBe(true);
    expect(inspectFileImports('module ../outside', 'go.mod').moduleName).toBeUndefined();
  });
});
