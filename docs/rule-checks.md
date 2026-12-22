# Rule checks (rules written as code)

Rule checks are project rules that a program can verify, so no model has to remember them. They live in
`.pullpilot/checks.yml`, run with **no AI call and no provider key**, and are exact: the same input always gives
the same answer. Use them for rules such as "every User query has `deletedAt: null`". Leave judgement calls to the
AI review and the rules in `.aipr.yml`.

A complete example is in [checks.example.yml](checks.example.yml).

## Where they run

| Command | What happens |
| --- | --- |
| `pullpilot check` | Checks uncommitted changes. Exits 1 if a violation is at or above `--fail-on` (default `high`). |
| `pullpilot check --staged` | Checks the staged version of files, for a pre-commit hook. |
| `pullpilot check --commit <ref>` / `--from <a> --to <b>` | Checks a commit or a branch range. |
| `pullpilot check --all` | Checks every tracked file (all lines count, not only changed ones). |
| `pullpilot review` | Adds the violations to the findings, marked `source: rule-check`. They never change the review exit code. `--no-checks` turns them off. |
| `pullpilot delegate review` | Adds `ruleChecks` to the plan. Each group lists its violations under `group.ruleCheckFindings` and in the rules text as pre-computed findings the agent need not rediscover. |
| `pullpilot checks import CLAUDE.md` | Prints a draft `checks.yml` from bullet rules. No model is used. |

Options: `--fail-on critical|high|medium|low|info`, `--format text|json` (or `--json`), `--checks-file <path>`.
Pre-commit hook: `pullpilot check --staged --fail-on high`.

Output lines look like `[HIGH] src/a.ts:12 · rule-check user-soft-delete`. In JSON each finding has
`source: "rule-check"`, `ruleKeys: [<id>]`, `priority`, `filePath`, `lineNumber`. The `review` JSON adds a
`ruleChecks` summary. Findings from checks are not subject to `min_severity` and are not scored by the risk engine.

## File format

```yaml
version: 1
checks:
  - id: unique-id          # letters, digits, - _ .
    severity: high         # critical | high | medium | low | info
    message: What is wrong, in a sentence.
    suggestion: Optional fix text.
    files: ["src/**/*.ts"] # globs, default all files
    exclude: ["**/*.test.ts"]
    enabled: true          # false = skipped (used by imported drafts)
    match: { kind: ... }
```

An invalid file stops the command with an error naming the check. Unknown severities, kinds and bad regexes are refused.

### `require-near`

Every call (or pattern) must have something near it.

* TS/JS: `call` lists callee names. `*` matches one name part, `**` several: `*.user.findMany` matches `tx.user.findMany`.
  `within: where` limits the search to that property of the argument object (`arg` picks the argument, default 0).
  `require` is `{ property, value }` (value compared as source text, found anywhere inside, including `AND: [...]`) or a regex string.
  A missing `where`, or a call with no argument, is a violation.
  When the argument is a variable or contains a spread (`{ ...filters }`) the check cannot tell and **does not report**.
* Any language: `pattern` is a line regex and `require` a regex that must match within `window` following lines (default 3).
* `unless`: regex over the call text. A match skips it.

### `forbid`

* TS/JS: `new: Date` and/or `call: [names]`, with optional `args: 0` (exact argument count).
* Any language: `pattern` (regex, optional `flags`). Lines that only hold a comment are skipped.

### `require-in-file`

`pattern` is a regex or a list. `mode: all` (default) needs every one, `any` needs one. Reported on line 1.

### `pair-with-test`

A changed file matching `files` needs a test file. Test files are `*.test.*`, `*.spec.*` and anything under
`__tests__`, `test` or `tests`. `tests` lists glob templates with `{dir}` and `{name}`; the default looks beside the
file, in a sibling `__tests__`, and in top-level test folders. `need: exists` (default) accepts an existing test;
`need: changed` needs the test to be part of the same change.

### Scope and suppression

* `scope: changed-lines` (default for `require-near` and `forbid`) reports only calls that touch an added line, like
  the review does. `scope: file` reports anywhere in a changed file. `require-in-file` and `pair-with-test` use `file`.
* Suppress one spot with a comment on the same or previous line: `// pullpilot-ignore user-soft-delete` (several ids
  may be listed; no id suppresses every check there).
* Files over 1 MB, binary files and files the review ignores are skipped and counted.

## Importing from CLAUDE.md

`pullpilot checks import CLAUDE.md > .pullpilot/checks.yml` reads bullet lines and drafts a check when it recognises
a shape: "every query ... include `x: y`", "never use `x`", "every route file must use `x`", "every ... needs a test".
Everything else is listed as a comment. Drafts are all `enabled: false` with `TODO` placeholders, so nothing runs until
you finish each one by hand and set `enabled: true`. Test it with `pullpilot check --all`.

## Limits

* AST matching sees syntax, not types: it cannot tell that `db` is a Prisma client, so list the names you use.
* Calls built dynamically or passed through variables are not analysed (see `require-near`).
* Regex matchers see lines, not structure.
