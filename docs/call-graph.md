# Function-level call graph

The import graph says which files relate. The call graph says which functions
do. For each function, method or class a diff touches, Pull Pilot lists:

- **callers**: unchanged code that calls or passes the symbol (a route handler
  given to `router.post` counts as a reference),
- **tests**: test files that use it,
- **siblings**: other definitions of the same thing: an `admin/` copy of a
  route handler (`parallel-route`), an identical body (`duplicate-body`), or a
  same-named function elsewhere (`same-name`, only when the name is rare).

## How it works

`apps/backend/src/services/call-graph/` parses TypeScript/JavaScript with the
TypeScript parser (already a dependency; syntax only, no type checking, nothing
executed). Each file becomes content-only facts: definitions, call/reference
sites, imports and re-exports. A symbol's callers are the uses that resolve to
it through a relative import (including namespace imports, aliases and
`export *` barrels), a same-file use, or, weakest, a unique exported name
(`name match`). Each hit says which. Test files are recognised by path
(`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `e2e/`).

Another language is one more `LanguageExtractor` (`types.ts`) registered in
`EXTRACTORS` in `index.ts`; nothing else is language-specific.

## Where it appears

- **Review prompt**: `buildReviewContext` adds a `callGraph` section (callers /
  tests / siblings) built only from files the review already read, so there are
  no extra downloads. Caps: 8 symbols, 12 callers, 8 tests and 6 siblings per
  symbol, 3,500 characters in total. The section says absence is not proof. It
  is dropped if it does not fit the prompt budget.
- **CLI** (no model call, no key; JSON on stdout):

```sh
pullpilot context callers processPayment            # name, Class.method or path:name
pullpilot context tests src/payment.ts:processPayment
pullpilot context siblings processPayment
pullpilot context graph [--commit <sha> | --from A --to B]   # every changed symbol
```

Output has `matches` (empty for an unknown symbol), `coverage` (files indexed,
skipped, freshly parsed, read from cache) and a `truncated` flag per symbol.

## Cache and safety

Facts are cached by `sha256(content)` plus extractor version in
`<git dir>/pullpilot/call-graph-v1.json`. A rerun re-parses only changed
files; the file keeps only entries touched by the latest run and is rewritten
atomically. A missing, corrupt or read-only cache is ignored. Files over
256,000 bytes, beyond 5,000 files, or that throw while parsing are skipped and
counted, never fatal. Files in `.aipr.yml` `ignore` are not indexed locally.

## Limits

Name and import matching, not type resolution: dynamic calls, `obj[method]()`,
decorators, package-alias (tsconfig `paths`) imports and calls through
variables are missed or fall back to a weaker `name match`. Method callers on
unknown receivers are matched by method name when few definitions share it.
A deleted or renamed symbol is not looked up in the old tree. In the hosted
review the graph covers only files the context index read, not the whole repo;
the CLI indexes the whole working tree. Only TypeScript/JavaScript is covered.
