# PullPilot and Alibaba Open Code Review

Model requested on both sides: `gemini-2.5-flash`. Alibaba CLI: `open-code-review v1.13.3 (375f64c) windows/amd64`.

Frozen selection: 8 cases. Paired attempts: 6; shared successful cases: 4. Unattempted cases are not clean results.

| Measure | PullPilot | Alibaba OCR |
| --- | --- | --- |
| Successful / attempted reviews | 4 / 6 | 5 / 6 |
| Known bugs found | 3 / 3 | 3 / 3 |
| Missed targets (includes failed reviews) | 0 | 0 |
| Unsupported defect comments | 0 | 0 |
| Duplicate / optional comments | 1 / 0 | 1 / 1 |
| Findings awaiting judgment | 0 | 0 |
| Attempts without usage receipts | 2 | 1 |
| Median successful duration (different timing scopes) | 8.10 s | 16.43 s |
| Reported input / output tokens | 11165 / 5892 | 47780 / 1436 |
| Input / output tokens on shared successful cases only | 11165 / 5892 | 44405 / 1355 |
| Currency cost | unavailable | unavailable |

Findings were source-audited; see labels and reviewer identity. This is not independent human validation.

The code trees and behavioral contract are the same. PullPilot receives frozen context and uses its production group planner plus offline security probes; OCR can retrieve source through its own tools and uses its built-in rules, low effort, and normal filtering. Gemini uses the native Google SDK in PullPilot and Google's OpenAI-compatible API in OCR. Prompts, output caps, context selection and retry policies differ. OCR includes CLI startup and local tool work; PullPilot timing excludes process startup. Neither includes GitHub delivery.

Usage is provider-reported; missing records are not zero usage. OCR cache fields omitted from JSON remain unknown. No current pricing was supplied, so currency costs remain unavailable. The small authored development sample is not a production benchmark or evidence of statistical superiority.

## Limits

- Matched input hashes do not prove identical external tool context/configuration. Record and audit vendor setup.
- No significance or superiority claim is made. Small public/repeated fixtures are not independent production samples.
- Timing scopes differ; do not compare their latency figures.
- API estimates and competitor subscription costs have different accounting; unknown costs remain unknown.
