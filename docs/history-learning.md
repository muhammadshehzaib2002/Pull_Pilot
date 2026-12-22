# Learning from your own history (CLI)

Repo-local, deterministic and offline: nothing here calls a model or a network. Hosted
learning (`developer_feedback_loop`, `pr_feedback_learning`, `historical_intelligence`)
is a separate, backend-side system; this works with the CLI alone.

Turn it off with `PULLPILOT_HISTORY_LEARNING=off`.

## Dismissed findings

Every finding in `pullpilot review` shows an id such as `fp_1a2b3c4d5e6f`.

```
pullpilot findings dismiss fp_1a2b3c4d5e6f --reason "count is validated upstream"
pullpilot findings dismiss src/pay.js:42 --category BUG --reason "..."   # for agent/delegate findings
pullpilot findings list [--json]
pullpilot findings restore fp_1a2b3c4d5e6f
```

Stored in `.pullpilot/dismissed.json` (commit it). The id is a hash of the category, the
normalised file path and the shape of the flagged line (spacing, literals, numbers and
case ignored), so it survives moving the code. It breaks when the flagged line itself
changes, on purpose. Dismissed findings are removed from the review (also from "Worth a
look") and the output says how many were hidden. Delegate reviews list dismissals in the
rules so your agent does not raise them again. `dismiss <id>` finds the finding in
`.git/pullpilot-last-findings.json`, written by your last review (never committed).

## Known-accepted decisions

```
pullpilot findings accept "login bypass for QA is intentional" [--area "src/auth/**"]
pullpilot findings unaccept ok_xxxxxxxxxx
```

Stored in `.pullpilot/accepted.json`. Added to the review rules as owner decisions not to
be re-raised (only for files matching `--area`, if given).

## Areas that have bitten you before

`pullpilot findings history` shows what is mined. It reads the last 500 commits whose
subject says fix, bug, revert, hotfix, regression or patch (tests, markdown and lockfiles
ignored) and, optionally, a human bug list. Areas (two directory levels) with two or more
fix commits or listed bugs become focus hints in the review rules and delegate output for
the files being reviewed. They are hints, never findings.

Bug list: the first of `docs/UNRESOLVED_BUGS.md`, `UNRESOLVED_BUGS.md`, `docs/BUGS.md`,
`BUGS.md`, or set it with `PULLPILOT_BUG_LIST=<path>` or `.pullpilot/history.json`:
`{ "bugList": "notes/bugs.md", "maxCommits": 500 }`. Each markdown heading (or each list item
when there are no headings) is one bug; paths mentioned in its text, matched against tracked files,
place it in an area. The file must stay inside the repository.

## Limits

Files 512 KB, 1000 entries per list, 500 bug-list entries, 2000 commits, 8 areas and 6000
characters per prompt block. A corrupt store stops the command with the file name.
