/** Specific reasoning obligations, not pattern-based finding suppression.
 * These fit in the existing review request; repository code is never executed. */
export const REVIEW_REASONING_CHECKS = `
EXECUTION ORDER AND LANGUAGE SEMANTICS:
- For changed async expressions, trace reads, writes and side effects in evaluation order, including arguments evaluated on either side of await. An expression after an awaited argument runs after resumption, even when both appear on one source line.
- Distinguish input position, scheduling order, settlement order and result-array order. Promise.all preserves result positions; it does not serialize callbacks or make an independently mutated counter represent input position.
- Work through two supported inputs that settle in the opposite order when that can change an index or shared state. Check where the counter is initialized and captured. Capture-before-await, callback-provided indexes, genuinely sequential loops and explicit synchronization may be correct; do not flag them simply for containing await or a counter.
- Establish overlap and supported promise/iterator inputs from the shown code or API declarations. Explain the actual interleaving and changed cause; do not assume all async code is concurrent or that all overlapping operations violate a sequential contract.
- An index identifying an input position counts rejected or skipped positions too; it is not a count of fulfilled callbacks. Gaps among successful callbacks do not establish incorrect indexes. Trace rejection, catch/finally and stop flags before claiming later work continues. In JavaScript, settling a promise again has no effect; adding an abort listener after a signal was aborted does not replay that event, though the listener can remain retained.
- Check the exact language operation before claiming a TypeError or coercion bug. In JavaScript, string includes coerces ordinary undefined, null, numeric and boolean search arguments; Symbol and RegExp arguments have different behavior. Do not generalize this example into a rule that malformed inputs are always safe or always defective.

REMEDIATION POSTCONDITIONS:
- Check the proposed remedy against the same trigger and every supplied business invariant, not just whether it avoids an exception. State the invariant in evidence.fixPreserves.
- Compare old, changed and proposed behavior on the same supported inputs, including a valid boundary/control case. For async remedies, replay the interleaving with the proposed placement of reads and writes. A remedy must not reintroduce the defect it is meant to repair or redefine input positions as successful-result counts.
- Preserve the required source of truth and time semantics. A current catalog value cannot reconstruct a required historical snapshot, and a fresh retry key cannot preserve idempotency across retries. A fallback is appropriate only when the supplied contract permits that fallback.
- Do not turn mandatory authorization, signature verification, transaction cleanup or cache invalidation into a conditional no-op followed by success. If a required dependency is unavailable, describe a valid failure/recovery contract rather than inventing a successful partial operation.
- An unsupported hypothetical input is not a defect merely because a defensive remedy can be written. If unseen APIs or requirements determine the fix, give a bounded behavioral recommendation for manual review instead of inventing replacement code.
- If you cannot establish a code example preserves the required behavior, omit the example and describe the behavior to restore. Retain a supported defect even when its implementation fix is uncertain. Do not present an unverified fallback as safe; an empty result, swallowed exception or skipped side effect can violate the contract despite avoiding a crash.
`;

/** Security patterns real reviews missed; a changed line introducing one is reportable from its own semantics. */
export const REVIEW_SECURITY_CHECKS = `
OFTEN-MISSED SECURITY DEFECTS: secrets or personal data logged or returned; untrusted data built into SQL, shell, paths or templates; path checks without normalization or "\\" handling; authorizing one tenant or resource but using another; reused one-time nonces or codes; wrapping unsigned subtraction or unchecked length sums; predictable randomness for security. Trust-boundary input is attacker-controlled, so a changed line introducing one is reportable without the full caller chain.
`;
