# Authenticate GitHub deliveries before parsing

## Problem and fix

The endpoint previously used a 25 MiB `express.json` parser before checking the
GitHub signature. The parser automatically inflated compressed bodies, allowing
small unauthenticated requests to allocate large decoded strings and JSON objects.

The GitHub router now mounts before the general JSON parser and applies this order:

1. Check verification configuration, signature-header format, content encoding,
   and JSON content type without reading the body.
2. Reserve from a shared 50 MiB body budget per API process. Known lengths reserve
   their size (at least 64 KiB); chunked/unknown lengths reserve the full 25 MiB
   allowance. This permits ordinary small-delivery bursts while bounding large
   unauthenticated uploads. Excess deliveries receive HTTP 503 with
   `Retry-After: 1`, without being buffered or queued.
3. Read at most 25 MiB of raw bytes with decompression disabled.
4. Verify the HMAC-SHA256 signature using the original bytes and a constant-time
   comparison. Discard invalid body buffers without parsing their JSON.
5. Parse authenticated JSON, release the raw bytes, and invoke the controller.

The HMAC covers the body, so a correctly shaped signature cannot be verified
without reading those bytes. The admission cap bounds that unavoidable buffering;
it is not a guarantee against every form of denial of service or an exact ceiling
on total process memory (the raw parser can temporarily copy buffered chunks).

## Compatibility and deployment

- Deploy the updated API. No migration or worker change is needed.
- Signed, uncompressed `application/json` deliveries still support exactly
  26,214,400 bytes, including chunked requests. Larger bodies return HTTP 413.
- Compressed GitHub bodies now return HTTP 415 without decompression. A proxy
  forwarding GitHub webhooks must preserve the original uncompressed bytes.
- Invalid or absent signatures return HTTP 401. Production without
  `GITHUB_WEBHOOK_SECRET` continues to fail closed, now before body ingestion.
- Ordinary API requests retain their 100 KiB parser and billing raw-byte capture.
- Header failures do not occupy body budget. Reservations release once on response
  completion or disconnect, including errors. Authenticated requests hold their
  reservation through the controller response as well.
- A 503 delivery is unsuccessful and is not recorded as a review. Inspect GitHub
  delivery history and redeliver missed deliveries when capacity is available;
  do not assume GitHub will automatically retry them.

## Regression coverage

Real HTTP tests exercise the production app/router/parsers/signature verifier:

- Signed push and PR deliveries above 100 KiB, exact 25 MiB allowance, oversize
  fixed-length and chunked bodies, tampering, unicode escapes, malformed JSON,
  safe logs, and billing byte preservation.
- Missing/malformed/duplicate signature headers rejected when the client sends
  only headers and no body; invalid HMAC rejected before malformed JSON parsing.
- Gzip, deflate, Brotli, and stacked encodings rejected without decoding.
- Twenty concurrent sub-30-KiB gzip bodies each representing 25 MiB of JSON are
  rejected, followed by successful health and signed-ping requests.
- Concurrent slow raw uploads bounded; excess request rejected before parsing;
  disconnects release capacity and a subsequent signed request succeeds.
- A simultaneous burst of twenty small signed deliveries is accepted.

Validation: the full backend suite passed with **2,109 tests passed and 81
external integration tests skipped**. The production TypeScript build and
`git diff --check` passed. The HTTP tests ran directly against the API; no live
production deployment, nginx runtime test, or production memory load test was run.

## References

- [GitHub signature verification](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- [Express raw parser and inflate setting](https://expressjs.com/en/resources/middleware/body-parser/)
- [GitHub delivery best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)
