# Versioned finding evidence

New review prompts request `{ "schemaVersion": 2, "findings": [...] }`.
Each finding includes `evidence.trigger`, `before`, `after`, `fixPreserves`, and
one to three source references. References carry the real path, source line,
side (`before`, `after`, `head`, or `context`), and an exact source-line quote.
Both related files and changed-source excerpts have source line labels.

The server checks shape/size, supplied coordinates and exact text, and requires
at least one actually added or removed diff line as evidence of changed cause.
It accepts removed-line evidence without inventing an inline anchor. Context
and head references are allowed only if the prompt renderer actually included
their complete source lines; cached but omitted source is not evidence.
Ambiguous coordinates, forged text, unknown schema versions and malformed v2
findings fail explicitly as an invalid model response. They are not converted
into a successful clean review or automatically retried at additional cost.

Matching source does not prove that the model's trigger is reachable, its
language semantics are correct, its severity is justified or its fix is safe.
Those remain review/adjudication questions. Evidence does not override security
scanners, deterministic repository rules, authorization, or delivery anchors.

Legacy provider envelopes remain compatible without checked evidence metadata.
Stored historical findings remain readable. Unversioned responses must not be
described as v2-checked. Raw model `evidence.version` or `sourceLineHash` values
are never trusted: provider normalization discards them and the v2 checker
constructs server metadata after checking actual supplied source.

Only reference coordinates and server-computed source-line hashes are stored
as citation metadata; the raw copied line is omitted. Explanation fields remain
bounded model-authored text. Stored evidence is shape-checked on rehydration.
Deduplication retains evidence only when its complete issue and remedy survive;
it does not attach one report's evidence to hybrid text from multiple reports.

The format adds no second AI request and keeps the existing input/output caps.
Invalid v2 evidence may increase failed reviews, so live evaluation must report
those failures alongside precision, recall, usage and latency before claiming
an improvement.
