# Collection receipt: initial pilot

This is collected source data and mock workflow validation, not an AI quality result.

| Language | Candidates | Frozen PRs |
| --- | --- | --- |
| Python | 15 | 2 |
| JavaScript | 15 | 0 |
| TypeScript | 12 | 1 |
| Java | 12 | 2 |
| Go | 12 | 1 |
| C# | 12 | 2 |
| C++ | 12 | 1 |
| PHP | 12 | 2 |
| Kotlin | 12 | 2 |
| Rust | 12 | 2 |
| Ruby | 12 | 2 |
| Swift | 12 | 0 |

Total: **150 candidates, 17 frozen PRs, 0 verified bug labels, 0 live AI reviews**.
The 50-PR development pilot and 1,000-PR final test set remain incomplete.
Six candidates were excluded for changed-language mismatch; other candidates remain pending.

The last collection batch paused at its request budget, with three public GitHub
API requests remaining according to the last response. Successful source reads
are cached for the next batch; server reset metadata is in pilot-manifest.json.
No customer credentials or rate-limit workarounds were used.

Those final three requests were subsequently used for separate final-test
candidate discovery: **88 metadata-only Python PR candidates, zero frozen**.
`test-manifest.json` records that incomplete, unbalanced pool and the latest
server receipt with **zero requests remaining**. Final source collection and
the other language pools remain pending; no final-test model was run.

The v1 lock and 876,821-byte compressed source/notices bundle are portable and
hash-verified. Restore instructions are in README.md. The manifest can advance;
the v1 lock/bundle must remain immutable. Publish a v2 lock/bundle for later inputs.

All 34 simulated trials ran: baseline 17 complete; investigation 6 complete and
11 partial. Partial means bounded source/tool evidence; complete is scoped to
the assigned diff and protocol, not full repository coverage. No case errored.
No model accuracy, token consumption, paid cost or live model latency was measured.
Validation: 18 new tests and 174 existing benchmark tests passed.

The benchmark was saved in separate local commits. GitHub rejected each push
with HTTP 403 because the account is suspended. No npm release or deployment
was performed.
