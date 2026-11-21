/** Specific reasoning obligations, not pattern-based finding suppression.
 * These fit in the existing review request; repository code is never executed. */
export const REVIEW_REASONING_CHECKS = `
EXECUTION ORDER AND LANGUAGE SEMANTICS:
- Trace every newly added guard and early return against previously accepted inputs. Check validation before normalization, deserialization defaults, and missing versus empty collections; preserve meaningful error responses as well as successful results. An intentional restriction still needs a supported contract.
- After acquiring a pooled buffer, lock, transaction or other owned resource, trace each subsequent throw/return/cancellation through release or ownership transfer. Account for finally, disposal and caller guarantees; describe lost pool reuse accurately without claiming a permanent leak of garbage-collectible memory.
- For changed async expressions, trace reads, writes and side effects in evaluation order, including arguments evaluated on either side of await. An expression after an awaited argument runs after resumption, even when both appear on one source line.
- Distinguish input position, scheduling order, settlement order and result-array order. Promise.all preserves result positions; it does not serialize callbacks or make an independently mutated counter represent input position.
- Replay two supported inputs settling in opposite order. Check counter initialization/capture; capture-before-await, callback indexes, sequential loops and synchronization may be correct. Await or counters alone prove no defect.
- Establish overlap and supported promise/iterator inputs from the shown code or API declarations. Explain the actual interleaving and changed cause; do not assume all async code is concurrent or that all overlapping operations violate a sequential contract.
- Input indexes include rejected/skipped positions; gaps among fulfilled callbacks need not be wrong. Trace catch/finally and stop flags before claiming continued work. JavaScript promises settle once; late abort listeners do not replay the event, but can remain retained.
- Check exact language semantics before claiming exceptions: JavaScript string includes coerces undefined/null/numbers/booleans, but Symbol/RegExp differ. Malformed inputs are neither automatically safe nor defective.

REMEDIATION POSTCONDITIONS:
- Check the proposed remedy against the same trigger and every supplied business invariant, not just whether it avoids an exception. State the invariant in evidence.fixPreserves.
- Compare old, changed and proposed behavior on the same trigger and valid boundary/control, replaying async reads/writes. A fix must not restore the defect or redefine input indexes as successful-result counts.
- Preserve the required source of truth and time semantics. A current catalog value cannot reconstruct a required historical snapshot, and a fresh retry key cannot preserve idempotency across retries. A fallback is appropriate only when the supplied contract permits that fallback.
- Do not turn mandatory authorization, signature verification, transaction cleanup or cache invalidation into a conditional no-op followed by success. If a required dependency is unavailable, describe a valid failure/recovery contract rather than inventing a successful partial operation.
- An unsupported hypothetical input is not a defect merely because a defensive remedy can be written. If unseen APIs or requirements determine the fix, give a bounded behavioral recommendation for manual review instead of inventing replacement code.
- When replacement code is unproven, retain the supported defect with behavioral advice. Empty results, swallowed exceptions or skipped side effects may break the contract despite preventing a crash.
`;

/** Security patterns real reviews missed; a changed line introducing one is reportable from its own semantics. */
export const REVIEW_SECURITY_CHECKS = `
OFTEN-MISSED SECURITY DEFECTS: secrets or personal data logged or returned; untrusted data built into SQL, shell, paths or templates; path checks without normalization or "\\" handling; authorizing one tenant or resource but using another; reused one-time nonces or codes; wrapping unsigned subtraction or unchecked length sums; predictable randomness for security. Trust-boundary input is attacker-controlled, so a changed line introducing one is reportable without the full caller chain.
REMOVED OR WEAKENED GUARDS: for each deleted or loosened check, ask what it protected: authorization or ownership, path decoding and normalization, size/count/allocation limits, rejection of repeated or duplicate messages, lower and upper bounds on values, bounds or overlap checks on memory copies, escaping, or regex backtracking limits. If nothing equivalent still protects that path, report it, however small the diff; the removed guard and the input it admitted are the evidence.
DENIAL OF SERVICE IS SECURITY: if a remote peer, client, parsed file or lower-privileged user can make changed code crash, allocate without bound, backtrack a regex, or loop or recurse without end, it is a security defect, not only a bug.
Use category SECURITY for these and name the weakness class in the issue (for example path traversal, missing authorization, unbounded allocation, ReDoS, uncontrolled recursion, out-of-bounds write, injection).
`;
