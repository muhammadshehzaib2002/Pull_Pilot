# What other AI code reviewers do that Pull Pilot does not (22 November 2026)

Sources are the vendors' own docs and blogs plus third-party write-ups (listed at the end). Most accuracy and
usage numbers in them are vendor claims or conflict between sources; they are context, not evidence.

## Feature comparison

| Feature | CodeRabbit | Alibaba OCR | Greptile | Cursor Bugbot | Qodo | Copilot review | **Pull Pilot** |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Reviewer reads files itself (agent with tools) | yes | yes (core design) | graph hops | yes (main design since 2026) | yes | yes (since Mar 2026) | **on by default since 22 Nov 2026; not yet measured on security** |
| Several passes, keep findings they agree on | – | – | – | yes (8 shuffled passes + vote, early design) | – | – | no (one draft + one verifier) |
| Second check of findings | – | precision-first by design | – | validator model | – | – | **yes** |
| Chat with the bot in PR comments | yes | – | yes | – | yes | yes | **no** |
| Learns from reactions / replies on the PR | yes ("learnings") | – | yes (👍/👎, replies) | – | yes | – | **no** (feedback only in Pull Pilot's own History page) |
| Tracks which rules are noise / comments addressed | – | – | yes | resolution rate | – | – | **no** |
| Rules mined from past human review comments | – | – | yes | – | yes (with source links) | – | partly (rules from docs, feedback → rule) |
| Merge gate (check that can block the merge) | yes (warning / error modes) | – | – | – | yes | – | **no** |
| Checks the PR against its linked issue | yes | – | – | – | yes (Jira, Linear, Azure) | – | **no** |
| One-click fixes | yes | – | – | yes | yes | yes | no (removed on purpose for safety) |
| Many linters / SAST tools | 40+ | – | – | – | – | CodeQL | own SAST, secrets, dependency scanners |
| Whole-repository scan, not just the diff | – | yes (`ocr scan`) | – | – | – | – | **no** |
| Cross-repository impact | – | – | – | – | yes | – | no |
| Tokens on the same 54 bugs (our runs) | – | **1.4M** | – | – | – | – | **2.45M** |

Pull Pilot has things most of them lack: a second check that cites source, "Please check" for undecided
security findings, a sandbox for testing behaviour, a missing-test analysis with draft tests, frozen review
plans with paid-step receipts, and its own benchmark.

## Recommendations

### A. For the final run (measuring only, no new features)

1. **Done differently (22 November 2026):** file reading is now on by default for every review, and the benchmark
   runs it with `--investigate true`, so the final run measures it directly
   ([plan](security-improvement-plan.md#the-one-final-run-after-all-changes)). The original recommendation was:
   **Test the agent mode on the holdout as a second configuration.** Bugbot and Copilot moved to a reviewer that
   reads files itself, and Pull Pilot's only real miss (AVideo) needed a second file. Pull Pilot's Claude Code
   delegation mode (`benchmarks/aacr/pullpilot-delegate-claude.cjs`) has never been run on the security set.
   Running it on the 18 holdout bugs and their fixed versions costs about 4-5% of a week. Without it, the final
   run cannot say whether the agent mode is better.

### B. After the final run: review quality and cost

2. **Several passes with agreement (Bugbot's early design).** Two or three draft passes over differently ordered
   diffs, keeping what at least two agree on, would cut the run-to-run variation we measured (43-47 of 54). It
   costs 2-3 times the draft tokens, so it should be an option, tried on tuning bugs first.
3. **Token use (OCR uses about 40% fewer tokens on the same bugs).** Measure where Pull Pilot's tokens go per
   case (instructions, context, diff, verifier), then cut. OCR's approach is deterministic file selection and
   rule matching before the model is called.
4. **Whole-repository security scan (OCR `scan`).** Audit existing code, not only new changes. Strong for "number
   one at finding security issues", and it reuses the reviewer, verifier and scanners.

### C. After the final run: what users of other tools expect

5. **Learn from the PR itself.** Treat 👍/👎 reactions, "resolved" threads and replies on Pull Pilot's comments as
   feedback, and measure the **addressed rate**: did the author change the flagged lines in a later commit? This
   gives a real-world precision number from every review, without labelling, and shows which rules are noise.
6. **Merge gate.** A GitHub check run / GitLab status that fails on confirmed critical or high security findings,
   with warning and blocking modes per repository.
7. **Chat with the bot.** `@pullpilot` in a PR comment to explain a finding, re-check it with more context, or
   mark it wrong (which feeds item 5).
8. **Linked-issue check.** Does the PR do what its linked issue asks, and does it change things outside it?
9. **Rules mined from past human review comments**, each linked to the comment it came from, in "suggested" mode
   until a person accepts it.
10. Later: verified one-click fixes (only when the sandbox has tested the patch), cross-repository impact.

## Sources

- CodeRabbit: [docs overview](https://docs.coderabbit.ai/overview), [pre-merge checks](https://docs.coderabbit.ai/pr-reviews/pre-merge-checks),
  [custom checks](https://docs.coderabbit.ai/pr-reviews/custom-checks), [linked issues](https://docs.coderabbit.ai/guides/linked-issues),
  [changelog](https://docs.coderabbit.ai/changelog), [InfoWorld, Aug 2026](https://infoworld.com/article/4208611/coderabbit-targets-ai-generated-code-overload-with-agentic-change-management.html)
- Alibaba OCR: [GitHub](https://github.com/alibaba/open-code-review), [InfoQ](https://infoq.com/news/2026/09/alibaba-opencodereview),
  [Botmonster: finds fewer bugs on purpose](https://botmonster.com/coding/alibaba-open-code-review-finds-fewer-bugs-on-purpose/)
- Greptile: [site](https://www.greptile.com/?format=markdown), [Morph comparison](https://www.morphllm.com/comparisons/greptile-vs-copilot),
  [Unblocked comparison](https://getunblocked.com/blog/unblocked-vs-greptile-code-review-comparison/)
- Cursor Bugbot: [Building Bugbot](https://cursor.com/blog/building-bugbot), [forum: re-run inconsistency](https://forum.cursor.com/t/re-run-inconsistency-with-bugbot-any-update/165035.md)
- Qodo: [governance launch](https://www.globenewswire.com/news-release/2026/06/23/3316032/0/en/Qodo-Launches-Governance-Infrastructure-for-the-AI-Coding-Era.html),
  [cross-repo review](https://thenewstack.io/qodo-cross-repo-code-review/), [rule system](https://www.qodo.ai/blog/introducing-qodo-rule-system/)
- Comparisons: [LogRocket](https://blog.logrocket.com/ai-code-review-tools-2026/), [Morph](https://morphllm.com/ai-code-review-tool)
