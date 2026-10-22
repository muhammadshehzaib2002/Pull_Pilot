---
name: pull-pilot
description: Review Git changes with the Pull Pilot CLI using the user's configured AI provider, then check and fix the findings. Use when the user asks for a Pull Pilot review of their current changes, a commit, or a branch.
---

# Pull Pilot review

## 1. Run the review

```bash
pullpilot review --audience agent [--commit <ref> | --from <base> --to <branch>]
```

- No target flags: staged, unstaged and untracked changes.
- `--commit <ref>`: one commit. `--from <base> --to <branch>`: the branch's changes since it left the base.
- Allow up to 10 minutes and capture all of stdout.
- If `pullpilot` is missing, stop and point the user to `plugins/pull-pilot/README.md` in the Pull Pilot repository.
- If no provider or key is set, tell the user to run `pullpilot config set provider <NAME>` and `pullpilot config set api_key -`, or use the `pull-pilot-delegate` skill, which needs no key.

## 2. Check each finding

Read the cited code. Keep confirmed findings, keep unclear ones with what would settle them, and drop unsupported ones with a one-line reason.

## 3. Fix and report

Fix confirmed issues whose fix is small and clearly correct; ask before larger changes. Report what was fixed, what was left and why, and the coverage line exactly as printed. Never hide failed or skipped files.
