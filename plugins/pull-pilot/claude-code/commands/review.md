---
description: Review code changes with a configured Pull Pilot provider.
argument-hint: "[--commit <ref> | --from <base> --to <branch>]"
---

Review the current code changes with the Pull Pilot CLI, check each finding, and report the ones that hold up. Make edits only when requested.

## Step 1: Run the review

```bash
pullpilot review --audience agent $ARGUMENTS
```

- No arguments: reviews staged, unstaged and untracked changes.
- `--commit <ref>`: one commit against its parent. `--from <base> --to <branch>`: the branch's changes since it left the base, like a pull request.
- Allow up to 10 minutes. Capture all of stdout.
- If `pullpilot` is not found, stop and point the user to the install steps in `plugins/pull-pilot/README.md` of the Pull Pilot repository. Do not try to install it some other way.
- If it reports that no provider or API key is set, tell the user to run `pullpilot config set provider <NAME>` and `pullpilot config set api_key -`, or offer `/pull-pilot:delegate-review`, which needs no key.

## Step 2: Check each finding

Findings are leads, not verdicts. For each one, read the cited code and decide:

- **Confirmed**: the trigger and consequence are real in this code. Keep it.
- **Unclear**: plausible, but depends on context you cannot see. Keep it and say what would settle it.
- **Unsupported**: the cited code does not do what the finding claims. Drop it and say why in one line.

## Step 3: Fix and report

- Make fixes only when the user requests them, after confirming the cited code and scope.
- Report what you fixed, what you left and why, and the review's coverage line exactly as printed. Never hide files marked failed or skipped.
