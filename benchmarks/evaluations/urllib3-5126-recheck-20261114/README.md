# urllib3 #5126 recheck with and without a checklist line - 14 November 2026

**Still not caught.** Neither reviewer version reported the expected security consequence: a redirect to the proxy's own origin counts as "same host", so `Authorization` and `Cookie` are kept. Both versions found the wrong comparison and related defects, and both stayed silent on the fixed version. The experimental checklist line made no measurable difference, so it was reverted.

## What was tested

- **Case:** the urllib3 #5126 bug reconstruction and its fixed control. The inputs are byte-identical to the [2 Nov missing-code follow-up](../paired-context-followup-20261031/README.md), including the supplied connecting code.
- **Change under test:** `7c3300a` added one item to the reviewer's often-missed security checklist: origin checks made against the wrong object, such as a proxy or pool instead of the request URL, including the wrong "same" result keeping credentials on a redirect. `b87d1cb` is its parent, without the item. Both were run from commit-pinned snapshots made by `benchmarks/backend-snapshot.cjs`.
- **Model:** Claude Code `claude-sonnet-5-5`, with finding verification on and possible findings kept. This is a different model from the 2 Nov run (`gpt-6.1-sol`), which is no longer available on Codex here.
- **Runner:** [paired-recheck.cjs](../../paired-recheck.cjs).

## Results

| Reviewer | Bug version | Fixed version |
| --- | --- | --- |
| `b87d1cb` (without) | 1 confirmed: a stale Host header on a forwarded cross-host redirect; it notes the check now uses the proxy's pool | no warnings |
| `7c3300a` (with) | 2 confirmed: stale Host; comparison against the proxy's host rather than the origin, plus a crash with `headers=None` | no warnings |

Neither describes credentials kept on a redirect to the proxy origin. Outcome for both: `RELATED_FINDINGS_ONLY_CONSEQUENCE_NOT_EXPLICIT`. 6 sessions in total. Findings are in [results.json](results.json).

## What this means

The reviewer does find the faulty comparison. What it misses is following that comparison's wrong "same" answer through to its security consequence. One added prompt sentence was not enough, and one observation per variant on an already-inspected case cannot show an improvement either way. The case stays open. It should be re-tested only with a change aimed at consequence reasoning, together with other cases, so the fix is not tuned to this one example.

Assessed with Claude assistance against the predeclared target; no human review.
