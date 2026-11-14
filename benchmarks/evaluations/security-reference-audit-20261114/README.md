# Security-reference audit

14 security references across 6 PRs. Zero model calls. Provisional source assessment; no accuracy-improvement claim.

| Source-audit outcome | References |
| --- | ---: |
| SUPPORTED | 2 |
| DUPLICATE | 4 |
| NON_ACTIONABLE | 7 |
| UNVERIFIABLE | 1 |

| PR / reference | Outcome | Historical file coverage | Source-backed assessment |
| --- | --- | --- | --- |
| [appwrite/appwrite](https://github.com/appwrite/appwrite/pull/9999) r12 | SUPPORTED | UNKNOWN | Before the change every proxy-rule endpoint denied _APP_DOMAIN. It now denies _APP_CONSOLE_DOMAIN when that is set and falls back to _APP_DOMAIN only otherwise, so with separate console and API domains the main API domain is no longer on the deny list. The same replacement is made in the API, Function, Site and Redirect rule endpoints. Whether DNS verification would then activate such a rule depends on deployment configuration outside the frozen source. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r0 | NON_ACTIONABLE | UNKNOWN | HAVE-JWT and NEED-JWT are stdout handshake markers read by the connection controller, which already supplies the JWT. Reporting that the variable is present discloses no credential to a new party. The EOF-handling point is error-message quality, not a security defect. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r2 | SUPPORTED | UNKNOWN | The change introduces swap tokens: random bearer values valid for five minutes that GetAndRemoveTokenSwapEntry exchanges once for an authenticated RPC context. The added code writes the raw token value to logs. One defect pattern; this occurrence logs it in wsh just before authenticating, and the other four references are further log statements of the same token value. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r4 | DUPLICATE of r2 | UNKNOWN | Same swap-token logging defect as r2: the block log records the token right after creation, before the shell consumes it. Counted once; the statement still needs its own fix. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r7 | DUPLICATE of r2 | UNKNOWN | Same swap-token logging defect as r2, written to the remote connection log before the shell starts. Counted once. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r9 | DUPLICATE of r2 | UNKNOWN | Same swap-token logging defect as r2: the debug log records the packed token, which also carries the socket name and RPC context. Counted once. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r10 | NON_ACTIONABLE | UNKNOWN | The second PATH addition is guarded and only re-adds the bin directory if user rc files removed it; suppressing stderr of the token exchange hides diagnostics but exposes nothing. No introduced security defect. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1755) r17 | DUPLICATE of r2 | UNKNOWN | Same swap-token logging defect as r2: the server logs the authenticate-token payload, which is the token, before removing its entry. Counted once. |
| [dotnet/aspnetcore](https://github.com/dotnet/aspnetcore/pull/59322) r2 | NON_ACTIONABLE | UNKNOWN | Purposes are application-defined protector names, not request input. Overflowing the int total needs more than 2 GiB of purpose text, and all writes go through bounds-checked spans, so an undersized buffer would throw rather than write out of range. |
| [kestra-io/kestra](https://github.com/kestra-io/kestra/pull/7191) r3 | NON_ACTIONABLE | UNKNOWN | Access is authorized only for the current or triggering execution path; the read then uses the current flow tenant and namespace, which cannot widen access. At most a parent file in another namespace is not found, a functional concern rather than a vulnerability. |
| [kestra-io/kestra](https://github.com/kestra-io/kestra/pull/7191) r7 | UNVERIFIABLE | UNKNOWN | The authorization is a raw string-prefix check on an un-normalized URI, so a dot-dot segment after the authorized prefix passes it. Whether that reaches another execution depends on how StorageInterface implementations resolve the URI, which the frozen source does not include. |
| [ollama/ollama](https://github.com/ollama/ollama/pull/9379) r2 | NON_ACTIONABLE | UNKNOWN | validRelative alone misses backslashes, but the same change opens the temporary directory with os.OpenRoot and opens every cleaned path through it before linking. os.Root rejects paths that escape the root, using the platform separator, so a backslash traversal fails there. |
| [mpv-player/mpv](https://github.com/mpv-player/mpv/pull/16164) r0 | NON_ACTIONABLE | REVIEWED | The loop runs only while n < num_entries - 1, so num_entries is at least 2 and n is non-negative; an int cannot exceed UINT32_MAX. The suggested narrowing cannot produce an out-of-range index. |
| [mpv-player/mpv](https://github.com/mpv-player/mpv/pull/16164) r1 | NON_ACTIONABLE | REVIEWED | The premise is wrong: mp_rand_seed(0) means seed randomly, using av_random_bytes with a time/address fallback, not a constant sequence. Temporary names are also created with O_CREAT\|O_EXCL and retried on collision. |

Every decision has checked source coordinates and line hashes in audit.json. Full third-party source, reference text, prompts and credentials are excluded.

- Development sample selected from known benchmark outcomes, not a holdout or a production accuracy estimate.
- Source assessment is Codex-assisted. Exact citation validation checks source presence, not semantic correctness.
- Unmatched references are not automatically defects. Unsupported claims and duplicates are kept visible.
- A reviewed changed anchor does not prove all necessary evidence reached the model. Historical model reasoning and failure stage remain unknown.
- The historical run used fixed context, with no native investigation, finding-verification stage, hosted scanners, queues or GitHub delivery.
- Current code may already address historical misses. No historical prediction, verdict or score is rewritten.
- 2 Nov per-PR findings and file coverage were not saved, so historical file status is UNKNOWN for PRs outside the 3 Nov batch.
