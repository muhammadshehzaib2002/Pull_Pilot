# Missed-reference audit

20 suspected misses across 14 PRs. Zero model calls. Provisional source assessment; no accuracy-improvement claim.

| Source-audit outcome | References |
| --- | ---: |
| SUPPORTED | 2 |
| DUPLICATE | 2 |
| NON_ACTIONABLE | 11 |
| UNVERIFIABLE | 5 |

| PR / reference | Outcome | Historical file coverage | Source-backed assessment |
| --- | --- | --- | --- |
| [PowerShell/PowerShell](https://github.com/PowerShell/PowerShell/pull/25780) r3 | NON_ACTIONABLE | REVIEWED | The reference requests symlink/junction hardening without a demonstrated attacker-controlled search path or changed trust boundary. Existence checks alone do not establish an introduced privilege or execution defect. |
| [libsdl-org/SDL](https://github.com/libsdl-org/SDL/pull/12964) r1 | NON_ACTIONABLE | REVIEWED | The new static helper is called with a real stack array and sizeof(data). The reference explicitly assumes a future null/zero-length caller; that caller is not a supported trigger in the shown change. |
| [cline/cline](https://github.com/cline/cline/pull/4786) r1 | SUPPORTED | REVIEWED | Successful state validation no longer clears the nonce, while the nonce becomes readonly service-lifetime state. A previously accepted authentication state remains valid on later attempts in the same service lifetime. This is a supported single-use-state regression; exploit impact beyond replay acceptance is not asserted. |
| [cline/cline](https://github.com/cline/cline/pull/4786) r2 | DUPLICATE of r1 | REVIEWED | Same service-lifetime nonce reuse and validation occurrence as r1. This is one defect, not another missed vulnerability. |
| [cline/cline](https://github.com/cline/cline/pull/4786) r4 | DUPLICATE of r1 | REVIEWED | The readonly nonce construction and removed per-attempt regeneration are the same authentication-state lifecycle regression as controller r1. Retain the reference but count one defect occurrence. |
| [alibaba/spring-ai-alibaba](https://github.com/alibaba/spring-ai-alibaba/pull/869) r1 | NON_ACTIONABLE | REVIEWED | Service-specific environment names and replacing a helper are naming/refactoring recommendations. The supplied change establishes neither conflicting credential assignments nor a concrete unauthorized operation. |
| [infiniflow/ragflow](https://github.com/infiniflow/ragflow/pull/7151) r4 | NON_ACTIONABLE | REVIEWED | Scalar string quoting was already absent in the unchanged equality branch. The new keyword branch retains an existing quoting weakness; this reference does not demonstrate a newly introduced injection occurrence. |
| [infiniflow/ragflow](https://github.com/infiniflow/ragflow/pull/7151) r9 | UNVERIFIABLE | REVIEWED | The added filter interpolates IDs returned from table results. The frozen source does not establish an attacker-controlled ID accepted by that storage contract. Parameterization advice alone cannot establish an introduced injection; the trust and ID constraints need investigation. |
| [valkey-io/valkey](https://github.com/valkey-io/valkey/pull/2141) r0 | NON_ACTIONABLE | REVIEWED | The change renames redis_config to server_config while retaining the existing cleanup lifetime. Setting a freed pointer to null for hypothetical future cleanup paths is not an introduced defect. |
| [valkey-io/valkey](https://github.com/valkey-io/valkey/pull/1889) r0 | NON_ACTIONABLE | REVIEWED | Moving redaction earlier is not established as the causal defect. The actual changed expression misuses C comma operators in snprintf format selection; the historical reviewer already reported that distinct concrete issue. Raw reference nonmatching here must not be called a silent review. |
| [valkey-io/valkey](https://github.com/valkey-io/valkey/pull/1485) r4 | UNVERIFIABLE | REVIEWED | The previous assertion is removed and an unsigned subtraction is present, but the frozen snapshot lacks the producer invariants needed to demonstrate bufpos below ref_block_pos on a supported path. A reachable underflow cannot be inferred solely from subtraction. |
| [valkey-io/valkey](https://github.com/valkey-io/valkey/pull/1485) r6 | NON_ACTIONABLE | REVIEWED | The reference assumes qb_pos corruption due to another unspecified bug and requests an extra guard. The changed bounded search does not itself establish a newly reachable corrupt state. |
| [mudler/LocalAI](https://github.com/mudler/LocalAI/pull/4577) r16 | UNVERIFIABLE | REVIEWED | A machine-tag response header is newly added, but the supplied source does not establish that MachineTag contains confidential machine data or a contract forbidding public exposure. Resolve its producer, contents and intended visibility before calling this a security defect. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1793) r1 | NON_ACTIONABLE | REVIEWED | The cited space check and unquoted command construction remain unchanged in the shown function. The reference supplies neither a newly introduced command-injection path nor a changed executable-validation contract; pre-existing concerns are not new misses. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1793) r2 | SUPPORTED | REVIEWED | The change adds a connection debug log that explicitly prints the newly packed swap token. This introduces an additional credential-bearing logging sink. The older full-command log is also unsafe, but is a separate pre-existing sink; unauthorized access to either log is not asserted. |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1998) r7 | NON_ACTIONABLE | REVIEWED | The cited invalid-component log is reached only when the component is empty, dot or dot-dot. Those values cannot carry injected log lines; the cited branch does not prove the claimed log-injection trigger. |
| [astral-sh/uv](https://github.com/astral-sh/uv/pull/12941) r0 | UNVERIFIABLE | SKIPPED (IGNORE_RULE) | A Cargo.lock edge does not establish that wiremock is a runtime dependency or included in a production binary. The reviewed manifest must determine dependency kind. This reference targets a file explicitly skipped by the historical ignore rule, not a reviewed clean file. |
| [filamentphp/filament](https://github.com/filamentphp/filament/pull/15267) r1 | UNVERIFIABLE | REVIEWED | The correctness of the concatenation depends on whether wrapJsonFieldAndPath returns a comma-prefixed, escaped path. That external framework implementation/contract is absent from the frozen source; a missing-comma or injection defect is not established. |
| [dotnet/aspnetcore](https://github.com/dotnet/aspnetcore/pull/62734) r0 | NON_ACTIONABLE | REVIEWED | The patch adds an allocation upper bound. The reference offers compatibility questions, additional bounds and constant extraction without evidence of a supported existing salt exceeding the limit or a newly introduced denial-of-service path. |
| [dotnet/aspnetcore](https://github.com/dotnet/aspnetcore/pull/62734) r2 | NON_ACTIONABLE | REVIEWED | Allocation before payload copying and exception handling already existed. This patch only adds an upper bound, reducing the prior allocation exposure. The requested earlier payload-length check does not identify an introduced regression. |

Every decision has checked source coordinates and line hashes in audit.json. Full third-party source, reference text, prompts and credentials are excluded.

- Development sample selected from known benchmark outcomes, not a holdout or a production accuracy estimate.
- Source assessment is Codex-assisted. Exact citation validation checks source presence, not semantic correctness.
- Unmatched references are not automatically defects. Unsupported claims and duplicates are kept visible.
- A reviewed changed anchor does not prove all necessary evidence reached the model. Historical model reasoning and failure stage remain unknown.
- The historical run used fixed context, with no native investigation, finding-verification stage, hosted scanners, queues or GitHub delivery.
- Current code may already address historical misses. No historical prediction, verdict or score is rewritten.
