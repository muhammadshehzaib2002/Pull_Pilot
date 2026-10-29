# Coding assistant integration checklist

`pullpilot agents install all` writes Pull Pilot's skills and rule into a project.
This page records which assistants read them, where that comes from, and whether
anyone has tried it in the real app yet. Update the last column after each check.

| Assistant | Folder it reads | Source | Tried in the real app |
| --- | --- | --- | --- |
| Claude Code | `.claude/skills` | [Claude Code plugins](https://code.claude.com/docs/en/plugins) | Not yet |
| Codex | `.agents/skills` | [OpenAI plugins](https://developers.openai.com/plugins/build/plugins) | Not yet |
| GitHub Copilot CLI | `.agents/skills` (also `.github/skills`, `.claude/skills`) | [Adding agent skills for Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) | Not yet |
| Gemini CLI | `.agents/skills` (also `.gemini/skills`) | [Gemini CLI skills](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md) | Not yet |
| Windsurf | `.agents/skills` (also `.windsurf/skills`) | [Cascade skills](https://docs.devin.ai/desktop/cascade/skills) | Not yet |
| Cline | `.cline/skills` | [Cline skills](https://docs.cline.bot/customization/skills) | Not yet |
| Cursor | `.cursor/rules/pullpilot.mdc` | [Cursor rules](https://prod.cursor.com/docs/rules) | Not yet |

Folder support was checked against each vendor's docs on 2026-10-29. Vendors move
these folders, so re-check the source when an assistant stops picking Pull Pilot up.

## How to check one assistant (about 5 minutes)

1. Install CLI 1.2.0 or newer, and confirm `pullpilot --version`.
2. In a test Git project with one small uncommitted change, run
   `pullpilot agents install all` (PowerShell: `pullpilot.cmd`).
3. Open the project in the assistant and start a **new** session.
4. Check that the skill is visible:
   - Copilot CLI: `/skills`.
   - Gemini CLI: `/skills list`; approve loading the skill when asked.
   - Windsurf: type `@pull-pilot` in Cascade.
   - Cline: the skill appears with an on/off toggle.
   - Claude Code, Codex, Cursor: ask "Which Pull Pilot instructions do you have?"
5. Ask: **Review my changes with Pull Pilot**.
6. Pass if the assistant runs `pullpilot delegate review --json`, reads each group,
   and ends with findings plus every file marked reviewed, skipped or pending.
   Fail if it reviews without running the CLI, or claims full coverage with pending groups.
7. Record the result, the assistant's version and the date in the table above.
