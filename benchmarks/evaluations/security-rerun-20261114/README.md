# Security-audit PRs re-reviewed with Claude Code - 14 November 2026

**The six AACR pull requests holding the 14 newly audited security references were reviewed again, and this time every finding is saved per PR. Both real defects the audit found were reported and confirmed: Appwrite's dropped API-domain deny entry, in all four rule endpoints, and WaveTerm's swap-token logging, at four of its five log sites. The three PRs whose references were all non-actionable got no findings.**

This is a new configuration: **Claude Code (`claude-sonnet-5-5`)**, not `gpt-6.1-sol`. Codex no longer offers `gpt-6.1-sol` on this account (`model_not_found`). Do not compare these numbers like-for-like with the 2/3 Nov Codex runs.

## What was run

- **PRs:** the six AACR PRs holding the 14 references in the [security-reference audit](../security-reference-audit-20261114/README.md), in the order of [prepared-lock.security-20261114.json](../../aacr/prepared-lock.security-20261114.json). They were prepared on 14 Nov from pinned public sources. Four snapshots are byte-identical to the audited ones; Kestra and Ollama changed under the current preparation code.
- **Reviewer:** commit `7c3300a`, built-in rules on, finding verification on, possible ("worth a look") findings kept, no native investigation. `7c3300a` includes an experimental checklist line for urllib3 #5126 that was later reverted (see [urllib3 recheck](../urllib3-5126-recheck-20261114/README.md)). That line concerns redirect origin checks, not any of these six PRs' defects.
- **Runner:** `benchmarks/aacr/claude.cjs`, Claude Code 2.1.322 with your subscription sign-in, no tools, no API keys. Usage stop: CLI-reported limits only.

## Results

All 6 PRs completed: 21 sessions, 1.12M input and 24K output tokens. Every finding is in [results.json](results.json). Location scores are in [score.json](score.json).

| Audit verdict | References | Located (same file, ±3 lines) |
| --- | ---: | ---: |
| Supported defects | 2 | **2** |
| Duplicates of those | 4 | 3 |
| Non-actionable | 7 | 1 |
| Unverifiable | 1 | 1 |

- **Appwrite:** reported at the referenced Redirect line and at the same change in the API, Function and Site endpoints. All confirmed.
- **WaveTerm:** the swap-token logging was confirmed at `wshcmd-root.go:156`, `blockcontroller.go:365`, `shellexec.go:324` and `wshproxy.go:144`. The `shellexec.go:324` finding also names the packed-token debug log at line 487, the fifth reference, but at a different line, so location matching misses it.
- **Kestra:** the reviewer reported the un-normalized prefix check in both `fileEmpty` and `fileExists`, conditioned on how storage resolves `..`. That matches the audit's unverifiable reference. The non-actionable Kestra r3 is "located" only because a separate finding (whole-file read, memory) sits near its lines.
- **ASP.NET Core, Ollama, mpv:** no findings. All their references were judged non-actionable.

Other findings, not yet judged: a PowerShell `Invoke-Expression` join problem and a possible nil `SwapToken` in WaveTerm, and the Kestra memory finding.

## Limits

- Location matching is a proxy. The supported-defect matches above were also read against the audit by Claude; there has been no human review.
- One run per PR, six PRs, selected because they hold audited references. This is not a recall or false-warning rate.
- No fixed-version controls were run for these PRs.

## How to redo it

```sh
# prepare the six PRs (no model calls), then put the committed lock in place
for id in $(node -e 'require("./benchmarks/aacr/prepared-lock.security-20261114.json").cases.forEach(c=>console.log(c.id))'); do
  node benchmarks/aacr/prepare.cjs --case "$id" --limit 1 --concurrency 1
done
cp benchmarks/aacr/prepared-lock.security-20261114.json .benchmark-datasets/aacr/lock.json
node benchmarks/aacr/claude.cjs --mode live --model sonnet --max-cases 6 --max-sessions 80 --verify-findings true --out .benchmark-runs/security-rerun
node benchmarks/aacr/security-rerun-score.cjs --run .benchmark-runs/security-rerun/claude-run.json --out .benchmark-runs/security-rerun/score.json
```

Back up `.benchmark-datasets/aacr/lock.json` and `preparation.json` first and restore them afterwards. Already-frozen cases need their status set to `PENDING` in `preparation.json` before they are prepared again.
