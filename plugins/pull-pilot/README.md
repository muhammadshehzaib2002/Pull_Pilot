# Pull Pilot in Claude Code, Codex and Cursor

Run Pull Pilot reviews on your own machine, before you push, from the coding agent you already use.

## Quick start: install skills, then just ask

Run these commands from the root of the Git project you want reviewed:

```sh
npm install -g pullpilot
pullpilot agents install all
```

Open the project in your coding agent, start a new session, and say:

> Review my changes with Pull Pilot

Use `all` or choose `claude`, `codex`, `copilot`, `gemini`, `windsurf`, `cursor`
or `cline`. Delegated review uses your agent's model and needs no separate
Pull Pilot provider API key. For a full-project audit, ask **Audit this project
with Pull Pilot**.

Agent installation requires CLI **1.2.0+** (`pullpilot --version`). npm currently
provides **1.1.1**, which lacks `agents install`. Until 1.2.0 is published,
[install the 1.2.0 archive](https://reviewer.shehzaib.com/local-review#install-archive)
or [build from the verified source](https://reviewer.shehzaib.com/local-review#build-from-source).
The guide also includes a manual prompt fallback. In PowerShell, use `npm.cmd`
and `pullpilot.cmd` if script execution is blocked.

There are two ways to review:

- **Pull Pilot review** (`pullpilot review`): Pull Pilot sends your changes to the AI provider you configure, with the same review rules, security checks and `.aipr.yml` handling as the GitHub App.
- **Delegated review** (`pullpilot delegate ...`): Pull Pilot picks the files and supplies its rules, and Claude Code, Codex or Cursor does the review with its own model. No Pull Pilot API key needed.

Local reviews do not include the GitHub App's repository context discovery or dashboard rules.

## 1. Install the CLI

Node.js 20.19+ or 22.12+ and Git are required. The [npm package](https://www.npmjs.com/package/pullpilot)
includes the engine; users do not need a repository checkout or backend build.

```bash
npm install -g pullpilot
pullpilot --version
```

In Windows PowerShell use `npm.cmd install -g pullpilot` and `pullpilot.cmd --version`.
If the older `@aipr/cli` installation occupies the command, uninstall it with
`npm.cmd uninstall -g @aipr/cli`, then install `pullpilot`.
The older verified [v1.1.0 archive](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.1.0)
is still available; download it and its `SHA256SUMS`, check the hash, then run
`npm install -g ./aipr-cli-1.1.0.tgz` from the download folder.

For a CLI-only workflow in Claude Code or Codex, follow the
[local review guide](https://reviewer.shehzaib.com/local-review); an agent plugin
is optional. Building locally does not publish a release. Maintainers can build
and install the archive from source:

```bash
git clone https://gitlab.com/muhammadshehzaib/pull_pilot.git pull-pilot
cd pull-pilot
npm ci --ignore-scripts
npm run cli:pack
npm install -g ./dist/releases/pullpilot-1.2.0.tgz
pullpilot --version
```

After pulling new changes, rebuild the archive and reinstall it. See the
[release guide](../../docs/cli-release.md) for checks and publication steps.

## 2. Configure a provider (skip for delegated reviews)

```bash
pullpilot config set provider CLAUDE   # or OPENAI, GEMINI, GROK, GROQ, DEEPSEEK, OLLAMA
pullpilot config set api_key -         # paste the key; it is not saved in shell history
pullpilot llm test
pullpilot rules check <path> [--json]
```

Settings are stored in `~/.pullpilot/config.json`, readable only by you. Environment variables override it: `PULLPILOT_PROVIDER`, `PULLPILOT_API_KEY`, `PULLPILOT_MODEL`, `PULLPILOT_OLLAMA_URL`, or the provider's own key variable such as `ANTHROPIC_API_KEY`. For Ollama, set `ollama_url` and `model` instead of a key.

## 3. Add it to your coding agent

### Quickest: install the skills into your project

Run this once from the root of the project you want reviewed:

```bash
pullpilot agents install all        # or one of: claude, codex, copilot, gemini, windsurf, cursor, cline
```

It writes Pull Pilot's own files only; nothing else in your project changes:

| Folder | Read by |
| --- | --- |
| `.agents/skills` | Codex, GitHub Copilot CLI, Gemini CLI, Windsurf |
| `.claude/skills` | Claude Code |
| `.cline/skills` | Cline |
| `.cursor/rules/pullpilot.mdc` | Cursor |

`copilot`, `gemini` and `windsurf` install the same `.agents/skills` files as `codex`.
Each assistant's own settings decide whether it loads project skills; see the
[integration checklist](../../docs/agent-integration-checklist.md) for how to check.
Use `--dry-run` to preview, and `--force` to replace older Pull Pilot files.
In PowerShell use `pullpilot.cmd`.

Start a new agent session, then just ask, with no long prompt to paste:

```text
Review my changes with Pull Pilot
Review this branch against main with Pull Pilot
Audit this project with Pull Pilot
```

`agents install` and `delegate review` need CLI 1.2.0. npm still has 1.1.1, so
until 1.2.0 is published, build and install the archive from source (see step 1).

### Claude Code plugin

Instead of the project skills, you can install the plugin for every project.
Run inside Claude Code:

```text
/plugin marketplace add https://gitlab.com/muhammadshehzaib/pull_pilot.git
/plugin install pull-pilot@pull-pilot
```

This adds `/pull-pilot:review` and `/pull-pilot:delegate-review`, accepting `--commit <ref>` or `--from <base> --to <branch>`, plus `/pull-pilot:scan [path]` for full-project audits.

### Codex plugin

```bash
codex plugin marketplace add https://gitlab.com/muhammadshehzaib/pull_pilot.git
codex
```

Open `/plugins`, install and enable **Pull Pilot**, then start a new task, for example:

```text
@Pull Pilot review my current changes
@Pull Pilot review this branch against main
@Pull Pilot scan this entire project, including unchanged files
```

### Cursor

Copy the whole `plugins/pull-pilot/` directory to `~/.cursor/plugins/local/pull-pilot/`, check that `~/.cursor/plugins/local/pull-pilot/.cursor-plugin/plugin.json` exists, then restart Cursor or run **Developer: Reload Window**.

## Command reference

```text
pullpilot agents install claude|codex|copilot|gemini|windsurf|cursor|cline|all [--dry-run] [--force]
pullpilot delegate review [--commit <ref> | --from <base> --to <branch>] [--group <id>] [--json|--markdown]
pullpilot review [--commit <ref> | --from <base> --to <branch>] [--format text|json] [--audience human|agent] [--timeout <minutes>]
pullpilot scan [path] [--group <id>] [--format text|json]
pullpilot llm test
pullpilot config set|get|unset <key> | show | path
pullpilot delegate preview|diff|rules [target] [-- <path>...]
```

Exit codes: `0` success (findings or not), `1` a review step failed, `2` bad usage. `--format json` is suitable for scripts and CI.

For `scan`, exit 0 means a manifest or source group was prepared, not that an
audit finished. The host agent reads each group, follows its full-file rules,
and reports findings and reviewed/skipped/pending coverage. No separate provider
key is required. See [scan selection and limits](../../packages/cli/README.md#audit-the-full-project-with-your-coding-agent).

`delegate rules` accepts the same review target, or explicit paths after `--`.
For each related group, request `pullpilot delegate rules <same target> -- <path>...`
so only that group's language packs and scoped owner rules are supplied. Built-in
packs require opt-in configuration and the `REVIEW_RULE_PACKS_MODE` setting;
see [review-rule setup](../../docs/language-specific-review-rules.md).
