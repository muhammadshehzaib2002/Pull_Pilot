# Enforced completion for delegate mode

In delegate mode Pull Pilot only plans; your coding agent reviews. `delegate submit` and
`delegate finish` let the CLI hold the agent to the plan. Nothing changes for anyone who never
calls them.

## The protocol

1. `pullpilot delegate review --json [target flags]` records the plan: every group and the hash of
   each file's diff.
2. For each group: `pullpilot delegate review --group <id> --json`, review it, then
   `pullpilot ledger mark <id> --reviewed` (or `--skipped "<reason>"` / `--failed "<reason>"`).
3. `pullpilot delegate submit --file findings.json` (or `--file -` for stdin).
4. `pullpilot delegate finish [--fail-on <severity>] [--min-confidence <0-1>] [--no-checks] [--json] [--allow-incomplete]`.

`submit` and `finish` rebuild the planned target (commit, range or staged) from the plan; target flags
are only needed to override it.

## Findings JSON

An array, or `{"findings":[...]}`. At most 200 findings and 1 MB per call. Unknown fields are refused.

```json
{"findings":[{
  "id": "optional, yours",
  "groupId": "g_…  (a group of the current plan; a unique prefix of 8+ characters works)",
  "file": "src/a.js", "line": 12,
  "severity": "CRITICAL|HIGH|MEDIUM|LOW|INFO",
  "category": "SECURITY|BUG|CORRECTNESS|PERFORMANCE|ARCHITECTURE|MAINTAINABILITY|STYLE|TESTING",
  "issue": "what breaks and why (max 2000)", "suggestion": "optional (max 1000)",
  "evidence": ["exact quoted code (max 5, 400 chars each)"],
  "skeptic": {"verdict": "upheld|weakened|refuted",
    "counterEvidence": [{"path": "src/a.js", "startLine": 10, "endLine": 12, "quote": "exact text", "kind": "guard"}],
    "confidence": 0.7, "reasoning": "optional"}
}]}
```

A bad submission exits 2 with every problem listed and stores nothing.

## What is checked, with no model

- The cited file and line must exist at the reviewed revision (working tree, index, or the commit).
- Quoted evidence uses the same rules as `--skeptic`: a quote that is not in the file is invalid when it
  reuses the file's own names, penalised when borderline, and ignored when it is an example attack payload.
- A `refuted` verdict needs a counter-evidence quote that really sits in the cited lines; otherwise it is
  downgraded to `weakened`. A finding with no usable verdict is flagged missing-verdict.
- Confidence is the skeptic score (severity x verdict, plus bonuses). The agent's own number can only lower it.
  Below the floor (default 0.35) a finding is listed under "Worth a second look" (JSON `secondLook`; `hiddenLowConfidence` is a deprecated alias of it), never dropped.
  Same split as `review --skeptic`: a finding whose cited line or quote is not in the file is reported as "dropped as unsupported" (JSON `droppedUnsupported`) with its reason.
- Dismissed findings (`pullpilot findings dismiss`) are suppressed and counted.
- Secret-like text is redacted (`safety.cjs`) before anything is stored. Findings live in the ledger file
  (`.pullpilot/ledger.json`, never committed). The same finding (same fingerprint) replaces itself, so retries are safe.

## What `finish` refuses

Exit `4` with a list when: a planned group was never read; was read but not marked; was marked reviewed but
a file in it changed since (stale); or a stored finding has no skeptic verdict. Groups marked skipped or failed
with a reason are accepted and reported as not reviewed. Rule-check findings (`.pullpilot/checks.yml`) are added
and count towards `--fail-on`. `--fail-on` counts the main list only; doubtful findings never block unless
`--fail-on-second-look` is passed. `--hide-second-look` shows only a count (`secondLookHidden`); the two flags cannot be combined.

Exit codes: `0` complete, `1` tool failure, `2` bad usage or no plan, `3` `--fail-on` matched, `4` incomplete.
`--allow-incomplete` prints the partial report under an INCOMPLETE banner and still exits `4`.

## Limits

The CLI proves coverage was marked and verdicts were attached. It cannot prove the agent read the code
carefully, or that a verdict is right; a dishonest agent can mark groups without reading them. A mark is only
accepted for a group that was actually read (`--group`) and, once the files change, it goes stale.
