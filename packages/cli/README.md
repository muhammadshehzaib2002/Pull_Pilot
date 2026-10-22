# Pull Pilot CLI

Review local Git changes from your terminal, Claude Code or Codex. The release
package includes the review engine and scanner workers; users need Node.js
20.19+ or 22.12+ and Git, with no backend checkout, database or build step.

## Install a release archive

Download `aipr-cli-1.0.0.tgz` from the publisher's release, then run:

```sh
npm install -g ./aipr-cli-1.0.0.tgz
pullpilot --version
```

This repository can produce that archive with `npm ci` and `npm run cli:pack`.
It is written to `dist/releases/`. A built archive can be shared directly;
the package is not yet claimed to be published on npm or a plugin directory.

## Review with your coding agent

The delegated mode supplies Pull Pilot's file selection and review rules while
Claude Code or Codex performs the review with its own model. It needs no
separate Pull Pilot provider key.

```sh
pullpilot delegate preview
pullpilot delegate rules
pullpilot delegate diff -- src/example.js
```

See the repository's [plugin installation guide](https://github.com/muhammadshehzaib/Pull_Pilot/blob/main/plugins/pull-pilot/README.md)
for the Claude Code and Codex plugins.

## Review with a configured provider

```sh
pullpilot config set provider CLAUDE
pullpilot config set api_key -
pullpilot review
pullpilot review --from main --to HEAD --format json
```

Paste the provider key at the prompt. Other providers are OPENAI, GEMINI,
GROK, GROQ, DEEPSEEK and OLLAMA. Ollama uses `model` and `ollama_url` settings
instead of a provider key. `pullpilot llm test` sends a small live test review
to the configured provider.

Local reviews honor `.aipr.yml` and run diff-based security checks. They do not
include the hosted GitHub App's repository context discovery, dashboard rules,
whole-file Semgrep scans or GitHub comment delivery. Delegated review quality
also depends on the host agent following the supplied rules and reading context.

Exit codes: 0 means completion, including reviews with findings; 1 means a
review or setup failure; 2 means invalid command usage.

## Language and path rules

`pullpilot rules check src/Main.java --format json` inspects the rules for a
path without calling a model. `pullpilot delegate rules -- src/Main.java`
supplies the same scoped rules to your coding agent. Without explicit paths,
delegated rules use the selected changed files and accept the usual target flags.

Built-in packs require both `REVIEW_RULE_PACKS_MODE=on` and the repository's
`review_rules: {version: 1, builtin_packs: true}` configuration. Mode `shadow`
records candidate selection without changing pack guidance sent to the model;
default mode is `off`. Scoped owner rules still apply in every mode. See
[supported packs, examples and rollout](https://github.com/muhammadshehzaib/Pull_Pilot/blob/master/docs/language-specific-review-rules.md).

## Maintainer checks

```sh
npm run cli:build
npm run cli:test
npm run cli:package:test
npm run cli:pack
```

The package smoke test installs a real archive outside the checkout, checks
delegation and scanner workers, loads every provider module, and runs a review
with a fake provider. It makes no model requests. Dependency installation may
contact the npm registry. `prepack` always rebuilds the shipped engine directly
from backend source; no install-time build or Prisma generation is required.

Publishing to npm requires access to the existing `@aipr` scope and a separate
publication step. This package is licensed AGPL-3.0-only; its LICENSE and the
engine's corresponding TypeScript modules are included in the archive.
