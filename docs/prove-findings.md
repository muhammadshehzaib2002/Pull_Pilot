# Prove findings by running them (`pullpilot review --prove`)

**This feature runs code written by an AI model on your machine.** It is off by default. Nothing runs unless you pass `--prove`.

## What already existed

- The [second model pass](finding-verification.md) (`CONFIRMED` / `REJECTED` / `UNVERIFIABLE`) reads the code but does not execute anything.
- [Behavioral verification](behavioral-verification.md) (migration `20261015000000_behavioral_verification`) runs developer-approved browser scenarios in the repository owner's GitHub Actions. It does not generate a test per finding and is not part of the CLI.
- Test-gap drafts (`services/test-gap`) write editable tests for missing coverage, never run them, and are not tied to findings.

`--prove` adds the missing piece for the local CLI: a generated test per finding, actually executed.

## How it works

1. For each finding (highest severity first, up to `--prove-max`, default 10) the model gets the finding, the file and the files it imports, and writes one minimal test that asserts the correct behaviour. It may answer "insufficient context" instead of guessing.
2. The test is written into a temporary copy (the touched file, its relative imports, project manifests such as `package.json`, `go.mod`, `pyproject.toml`). Your working tree is never written to. For jest/vitest, `node_modules` is linked into the copy (process sandbox) or mounted read-only (container sandbox).
3. It runs with a timeout (default 30 s, `--prove-timeout`), output capped at 16 KB, a scrubbed environment (no tokens, a throwaway `HOME`, `GOPROXY=off`), and in its own process group that is killed on overrun.
4. The result is attached to the finding as `proof`:
   - **VERIFIED**: the test failed on an assertion, as the finding predicts. The test and output are shown.
   - **REFUTED**: the test passed, so the code behaved correctly for it.
   - **UNVERIFIABLE**: no test could be built or it crashed without a failed assertion (syntax error, missing module, timeout, unsupported language, model declined). The reason is given. A crash never counts as proof.

Runners: JavaScript (jest or vitest if in `package.json`, otherwise `node:test` for `.js/.cjs/.mjs`), Python (pytest if configured, otherwise plain `assert` via `python3`), Go (`go test`). Other files are UNVERIFIABLE.

## Isolation

`--prove-sandbox auto|container|process|none` picks where the test runs (default `auto`).

- **container**: a Docker container that can see only the temporary copy. See "Container sandbox" below.
- **process**: the older process-level wrapper. `sandbox-exec` on macOS (no network, writes only inside the copy, **but reads are not blocked**) or `unshare -n -r` on Linux (no network only, **files stay readable**). If neither exists nothing runs and the finding is UNVERIFIABLE, unless you pass `--prove-allow-no-isolation`.
- **none**: no isolation at all (scrubbed environment and temp directory only). Needs `--prove-allow-no-isolation` as well, so it cannot happen by accident.
- **auto**: container when Docker is usable and the image is present; otherwise process-level, with a one-line warning on stderr that the test could read your files. **container** is strict: it refuses (the finding is UNVERIFIABLE, nothing runs) when Docker or the image is missing.

Every proof records which sandbox ran it (`proof.sandbox`: `container`, `process` or `none`), text and Markdown show `[sandbox: ...]`, and the run summary counts them.

## Container sandbox

Each test runs as `docker run` with: `--network none`, `--read-only` root filesystem, a 256 MB `/tmp` tmpfs, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 256`, `--memory 1g` (swap equal, so no swap), `--cpus 2`, a non-root user (your uid/gid so the mounts are readable, or 65534 if you are root), `--pull never`, and a unique `--name`. The container gets only an explicit, scrubbed environment (no host variables, no tokens), no Docker socket, and exactly these mounts:

| Mount | Mode | What |
| --- | --- | --- |
| `/work` | read-only | the temporary copy (finding file, related files, manifests, the generated test) |
| `/scratch` | read-write | an empty throwaway directory (`HOME`, npm cache); `/tmp` is the only other writable place |
| `/work/node_modules` | read-only | jest/vitest runs only: your project's `node_modules` |

**node_modules choice.** The old process sandbox symlinked `node_modules` into the copy; inside a container a symlink would dangle or point into the host tree. Instead the copy gets an empty `node_modules` folder and your project's real `node_modules` is bind-mounted read-only over it. This keeps jest/vitest working without copying hundreds of MB. Costs: the test can read your dependencies (they are already project files, not secrets), symlinks inside `node_modules` that point outside it (workspace links) dangle, and native binaries built for macOS (esbuild, swc, rollup) will not run in the Linux container, so such runs end UNVERIFIABLE, never VERIFIED. `node:test`, Python and Go runs need no mount.

**Timeout.** The wall-clock limit (`--prove-timeout`) kills the `docker` client, then Pull Pilot runs `docker kill` and `docker rm -f` on the container by name, so nothing keeps running. `--rm` removes it in the normal case. Output is capped at 16 KB as before.

**Images** (tags only, never `latest`; digests are not pinned because they cannot be verified offline):

| Runners | Image |
| --- | --- |
| jest, vitest, node:test | `node:22-bookworm-slim` |
| pytest, plain Python asserts | `python:3.12-slim-bookworm` |
| go test | `golang:1.23-bookworm` |

Override one with `PULLPILOT_PROVE_IMAGE_NODE`, `PULLPILOT_PROVE_IMAGE_PYTHON` or `PULLPILOT_PROVE_IMAGE_GO` (for example a Python image that already has pytest; the stock one does not, so pytest findings end UNVERIFIABLE with "No module named pytest"). Pull Pilot never pulls inside a review unless you pass `--prove-pull`. Run `pullpilot prove doctor` (add `--json`) to see whether Docker is installed and reachable, which images are present, and the exact `docker pull` commands; it exits 0 when everything is ready and 1 otherwise. Go tests have no network, so modules that need downloads cannot build; vendor them or expect UNVERIFIABLE.

**What a container does and does not protect.** It stops the test reading your home directory, ssh keys, other repos and environment, writing outside the scratch area, and reaching the network. It is not a security boundary against a determined attacker: the kernel is shared with the host, a kernel or Docker escape would bypass it, you are trusting the image you pulled (a tag can be re-pointed upstream), and CPU, memory and process limits are best effort. Do not point `--prove` at code and prompts you do not trust just because it runs in Docker.

## Options

```
pullpilot review --prove                      add proof to every finding (policy: flag)
pullpilot review --only-proven                same, and hide everything not VERIFIED
pullpilot review --prove --prove-policy hide-refuted
pullpilot review --prove --prove-timeout 60 --prove-max 5 --json
pullpilot review --prove --prove-sandbox container     refuse to run unless Docker is usable
pullpilot review --prove --prove-pull                  allow pulling a missing image (explicit opt-in)
pullpilot prove doctor [--json]                        Docker status, images, docker pull commands
```

Policies (`--prove-policy`): `flag` (default; keep all, label them), `hide-refuted` (drop refuted), `only-proven` (keep only verified; same as `--only-proven`). Hidden findings are counted in the summary and listed under `proof.hiddenFindings` in JSON, never silently lost. Findings beyond `--prove-max` are marked UNVERIFIABLE ("not tested").

## Output

Text and Markdown show a `Proof:` line per finding (Markdown also the test and output) and a summary line. JSON adds `findings[].proof` (`verdict`, `reason`, `framework`, `testPath`, `test`, `output`, `outputTruncated`, `exitCode`, `isolation`, `sandbox`, and `image` for containers) and a top-level `proof` object (`policy`, `VERIFIED`, `REFUTED`, `UNVERIFIABLE`, `sandboxes`, `hidden`, `hiddenFindings`).

## Limits

A failing test proves only what the test asserts; the model may write a test that fails for the wrong reason or does not match the finding. Treat VERIFIED as strong evidence to read, not a verdict. Needs project dependencies already installed. Only the local `review` command supports it (not `delegate`, `scan` or hosted reviews). Every proved finding costs one extra model request.
