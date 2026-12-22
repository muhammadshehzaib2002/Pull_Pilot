# Prove findings by running them (`pullpilot review --prove`)

**This feature runs code written by an AI model on your machine.** It is off by default. Nothing runs unless you pass `--prove`.

## What already existed

- The [second model pass](finding-verification.md) (`CONFIRMED` / `REJECTED` / `UNVERIFIABLE`) reads the code but does not execute anything.
- [Behavioral verification](behavioral-verification.md) (migration `20261015000000_behavioral_verification`) runs developer-approved browser scenarios in the repository owner's GitHub Actions. It does not generate a test per finding and is not part of the CLI.
- Test-gap drafts (`services/test-gap`) write editable tests for missing coverage, never run them, and are not tied to findings.

`--prove` adds the missing piece for the local CLI: a generated test per finding, actually executed.

## How it works

1. For each finding (highest severity first, up to `--prove-max`, default 10) the model gets the finding, the file and the files it imports, and writes one minimal test that asserts the correct behaviour. It may answer "insufficient context" instead of guessing.
2. The test is written into a temporary copy (the touched file, its relative imports, project manifests such as `package.json`, `go.mod`, `pyproject.toml`). Your working tree is never written to. `node_modules` is linked read-only-by-convention for jest/vitest.
3. It runs with a timeout (default 30 s, `--prove-timeout`), output capped at 16 KB, a scrubbed environment (no tokens, a throwaway `HOME`, `GOPROXY=off`), and in its own process group that is killed on overrun.
4. The result is attached to the finding as `proof`:
   - **VERIFIED**: the test failed on an assertion, as the finding predicts. The test and output are shown.
   - **REFUTED**: the test passed, so the code behaved correctly for it.
   - **UNVERIFIABLE**: no test could be built or it crashed without a failed assertion (syntax error, missing module, timeout, unsupported language, model declined). The reason is given. A crash never counts as proof.

Runners: JavaScript (jest or vitest if in `package.json`, otherwise `node:test` for `.js/.cjs/.mjs`), Python (pytest if configured, otherwise plain `assert` via `python3`), Go (`go test`). Other files are UNVERIFIABLE.

## Isolation

The command is wrapped in `sandbox-exec` (macOS: no network, writes only inside the copy) or `unshare -n -r` (Linux: no network). If neither exists, nothing runs and the finding is UNVERIFIABLE, unless you pass `--prove-allow-no-isolation`, which runs the test with only the scrubbed environment and the temp directory (no network block). Windows has no isolation and needs that flag. This is process-level isolation, not a container: a hostile test could still read files your user can read (on Linux) or consume CPU until the timeout. Do not use `--prove` on code you do not trust, and know that code comments in the reviewed files can try to steer the model.

## Options

```
pullpilot review --prove                      add proof to every finding (policy: flag)
pullpilot review --only-proven                same, and hide everything not VERIFIED
pullpilot review --prove --prove-policy hide-refuted
pullpilot review --prove --prove-timeout 60 --prove-max 5 --json
```

Policies (`--prove-policy`): `flag` (default; keep all, label them), `hide-refuted` (drop refuted), `only-proven` (keep only verified; same as `--only-proven`). Hidden findings are counted in the summary and listed under `proof.hiddenFindings` in JSON, never silently lost. Findings beyond `--prove-max` are marked UNVERIFIABLE ("not tested").

## Output

Text and Markdown show a `Proof:` line per finding (Markdown also the test and output) and a summary line. JSON adds `findings[].proof` (`verdict`, `reason`, `framework`, `testPath`, `test`, `output`, `outputTruncated`, `exitCode`, `isolation`) and a top-level `proof` object (`policy`, `VERIFIED`, `REFUTED`, `UNVERIFIABLE`, `hidden`, `hiddenFindings`).

## Limits

A failing test proves only what the test asserts; the model may write a test that fails for the wrong reason or does not match the finding. Treat VERIFIED as strong evidence to read, not a verdict. Needs project dependencies already installed. Only the local `review` command supports it (not `delegate`, `scan` or hosted reviews). Every proved finding costs one extra model request.
