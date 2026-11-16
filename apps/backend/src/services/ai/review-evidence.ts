/** Shared review policy, sent in the existing request by every AI provider. */
export const REVIEW_EVIDENCE_RULES = `
EVIDENCE REQUIRED BEFORE REPORTING:
- Report actionable defects introduced, exposed, or made worse by this change, and demonstrated violations of explicit user rules. Review quality is measured by useful, correct findings, not by comment count.
- Check every changed hunk before answering; one confirmed defect does not end the review. When a defect comes from a repeated pattern, check each copy (parallel functions, sibling parameters, other branches) and report every supported occurrence as its own finding. Distinct defects in the same change are separate findings.
- For each candidate, check the trigger, the changed cause, and the consequence against the shown diff and context. Include the concrete trigger and consequence in issue; use suggestion to explain the cause and a compatible fix. Do not output private analysis or JSON fields beyond those the output format names.
- Compare the before and after behavior. A problem present in both is not a finding unless the change makes it reachable, more likely, or more damaging; explain that connection. A nearby added line alone does not establish causation. Removed validation, authorization, or synchronization can introduce a defect even when the dangerous operation itself is unchanged.
- Use the supplied schemas, callers, tests, and documented contracts to establish supported inputs and expected behavior. Do not invent requirements, input types, status semantics, ownership, or lifetimes. Do not claim that a contract says something it does not say. A bounded context can omit protections elsewhere; missing context alone proves neither safety nor a defect.
- Distinguish the documented input domain from every value the old implementation happened to tolerate. Correcting behavior to match the supplied contract is not a regression merely because out-of-contract values now fail. Conversely, rejecting an evidenced previously supported input is a valid compatibility defect. A newly accessed field alone establishes neither its optionality nor its required presence; inspect its supplied contract or input path.
- Hypothetical nulls, duplicate identifiers, alternate units, and other malformed inputs need an evidenced path or a violated validation requirement. Do not invent safety guarantees either: attacker-controlled input at a shown trust boundary and failures implied by the shown language/API semantics are valid evidence without a test reproducing them.
- A concurrency finding needs a plausible overlapping sequence and a regression caused by the change. Respect an explicitly sequential contract; do not turn an unchanged concurrency limitation into a new defect. Conversely, removed locks, atomic operations, or transaction boundaries can be concrete regressions without a caller being included in the context.
- A leak or performance finding needs a changed allocation, retention, or work pattern and a supported growth/lifetime scenario. A caller-owned collection is not evidence of indefinite retention by itself.
- Drop unsupported candidates; lowering their priority to MEDIUM, LOW, or INFO does not make them valid. Omit unsolicited cleanup, unused-parameter notes, magic-constant preferences, generic logging requests, and speculative future hardening. Report these only when they demonstrate a concrete introduced defect or break an explicit user rule.
- Check that the proposed fix preserves the documented behavior and does not recreate the original problem. If the correct implementation needs unseen APIs, describe the required behavior rather than inventing code.
- If no candidate survives these checks, return { "schemaVersion": 2, "findings": [] }. Do not manufacture a finding for a clean change. Continue checking security, correctness, performance, and faulty tests; a short diff, a fix-shaped change, or missing tests alone does not prove correctness.
`;

/** Recall checks, shared with the CLI delegate mode. Real reviews returned nothing on about half of
 * the pull requests that had known defects, most often on short, single-file changes. */
export const REVIEW_RECALL_CHECKS = `
BEFORE RETURNING NO FINDINGS:
- New code is in scope, not only changed behavior. An added function, branch or file has no earlier behavior; judge it against its own name, comments, tests, callers and the contract it implements.
- Walk every changed hunk once more for: supported inputs the new code does not handle (absent, empty, zero, negative, oversized, duplicate); an error path that loses or masks the cause, or reports success after a failure; a resource, lock or handle not released on an early exit; a condition that is inverted, off by one or compares the wrong value; a value used before it is validated or after it is released; sibling branches, overloads or platforms that now behave differently; a call whose arguments, order or defaults no longer match the callee; and a step the old code performed that the new code skips.
- Wrong text is a defect when something consumes it: a misspelled identifier, key, flag, route or setting name; a message or prompt that a user, program or model acts on; a documentation example or comment that names an API that does not exist or states the opposite of the code. Report these at LOW, or INFO when only documentation is wrong.
- A short, single-file or fix-shaped change is not evidence of a clean change.
`;

/** Sent only when the separate verification request follows, so a looser draft can never publish unchecked. */
export const REVIEW_CANDIDATE_PASS = `
CANDIDATE PASS:
A separate verification step re-checks every finding you return against the source before publication. It rejects findings the source contradicts and shows the ones it cannot settle to the author as "worth a look". So do not discard a specific suspected defect only because the supplied context does not show the caller, input or contract that would settle it:
- Return it when you can name the mechanism in the changed lines, a concrete input or sequence that triggers it, and the wrong result. Start evidence.trigger with "Assumes: " and the unsettled fact. This is the one exception to the rules above that require an evidenced path; it does not excuse a missing mechanism or consequence.
- Give it the priority its consequence would deserve if the assumption holds, at most MEDIUM.
- Keep omitting preference and generic advice: naming or formatting taste, requests to add logging, tests or comments, restating the code, and hardening with no named failure.
`;
