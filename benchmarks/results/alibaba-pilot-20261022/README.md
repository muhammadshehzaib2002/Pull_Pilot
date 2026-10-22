# Alibaba comparison pilot — 2026-10-22

Both tools found the **three known bugs that were attempted**. Each also emitted
one duplicate SQL finding. This is a small development pilot, not evidence that
either tool is better overall.

Both sides requested `gemini-2.5-flash`. The vendor was the official checksum-pinned
Open Code Review v1.13.3 Windows AMD64 build (`375f64c`). Frozen source trees and
behavioral contracts match; prompts, context retrieval, built-in checks, effort,
retry policy and output limits differ. The workflow and amendments are recorded
in the [implementation plan](../../../docs/alibaba-comparison-plan.md).

| Case | PullPilot | Alibaba OCR |
| --- | --- | --- |
| SQL injection introduced | Found; one duplicate | Found; one duplicate |
| SQL parameter binding restored | Completed, no findings | Completed, one praise comment |
| Receipt uses current catalog prices | Found | Found |
| Receipt uses captured order prices | Rate-limit failure | Completed, no findings |
| Repeated cancellation restores stock twice | Found | Found |
| Cancellation restores stock once | Provider unavailable | Provider rate-limit failure |
| Test does not await payment | Not attempted | Not attempted |
| Test awaits payment | Not attempted | Not attempted |

Six of eight planned cases were attempted. Four succeeded on both sides.
PullPilot completed 4/6, and OCR completed 5/6. The daily Gemini request quota
stopped the pilot; the rate-limit failure on the earlier native control was
retained when continuing with unattempted cases. No failed paid request was
replayed by the harness. OCR's own SDK did retry its final request five times;
that retry report is preserved in its run JSON.

Every returned comment was inspected against the before/after source, contract
and existing executable bug/fix proofs. Three target bugs were confirmed per
tool, with one duplicate per tool. OCR's praise of the SQL fix is a non-defect
comment, not an unsupported bug warning. No unsupported defect comments were
observed in this limited sample. Only one correct control completed on both
sides, so the pilot cannot establish a low false-positive rate on real PRs.
This is a **Codex-assisted audit; independent human validation remains pending**.

Read [comparison.md](comparison.md) for counts, timing boundaries and token
subtotals, or [comparison.json](comparison.json) for the four shared successful
cases separately. Currency costs remain unknown: no verified pricing was
supplied and several cache/failed-request usage fields were unavailable. A
faster or cheaper product cannot be inferred from these different timing scopes
and incomplete billing records.

The two setup failures happened before any OCR AI dispatch: a missing provider
entry, then a 20,000-token budget below OCR's 21,956-token first-group estimate.
They are retained in [setup-attempts.json](setup-attempts.json). The budget was
amended to 60,000 before OCR's first prediction, and the original paid native
answer was reused. Raw sessions, profiles, private mappings and logs remain in
the ignored local benchmark directory. Published run IDs identify curated
snapshots and retain hashes of their source aggregates.

The observed duplicate comments provide a concrete next improvement to test:
combine reports of the same underlying defect across model/scanner output,
then rerun a separate comparison after quota is available. Do not change the
frozen predictions or label them as new evidence for that future implementation.
