# Separate xAI Grok and Groq

## Confirmed issue

The vault offers `GROK` as xAI Grok, but production Compose and its environment
example point `GROK_BASE_URL` at Groq and select a Groq-hosted model. Deployment
instructions also tell users to store Groq keys as `GROK`. Provider identity,
credentials and destination therefore disagree.

## Plan

1. Add a separate Prisma `GROQ` enum member and provider factory implementation.
   Give it independent `GROQ_BASE_URL`, `GROQ_MODEL`, prompt budget and usage
   identity. Keep `GROK` for xAI and correct production/example defaults.
2. Validate each adapter's endpoint before constructing the SDK, rejecting
   cross-company/stale overrides without echoing configuration or credentials.
   Use the existing JSON parsing, output caps, cancellation, retry and evidence
   checks for Groq as well.
3. Accept `GROQ` in vault validation and expose distinct company/endpoint labels
   in the UI. Include Groq in review model metadata and the benchmark runner.
4. Mark existing `GROK` vault rows as needing provider confirmation in the schema
   migration. Block their use before SDK calls and explain re-saving in the UI.
   A successful authenticated save clears the flag and re-encrypts the key for
   the selected provider, preserving owner/provider binding. Never relabel old
   ciphertext automatically: it could contain either company's key.
5. Update setup/benchmark documentation. Add routing, Compose defaults, vault
   selection, confirmation, crypto-binding and shared provider regression tests.
   Generate Prisma, run tests/builds/lint, review and push to GitHub.

## Rollout

Apply `20261027000000_groq_provider` before starting the new API and workers;
production's backend runs `prisma migrate deploy`. Deploy the frontend with them.
Stop all old API and worker instances during the upgrade so they cannot create
or use ambiguous records. Move
Groq endpoint/model/budget overrides from `GROK_*` to `GROQ_*`; `GROK_BASE_URL`
must be xAI's endpoint. Old cross-company overrides now fail closed locally.
Users with an existing `GROK` row must select **Groq** or **xAI Grok** and re-save
their key. The database migration does not decrypt or transmit any credential.
Do not update `vaults.provider` manually: encrypted keys authenticate that value.
Keep `ENCRYPTION_KEY` unchanged and follow the earlier vault owner-binding rollout
for other legacy keys. No production migration or paid API request is part of
this code/test/push task. Existing historical benchmark artifacts stay unchanged.

## Official references checked

- [xAI Chat Completions](https://docs.x.ai/developers/model-capabilities/legacy/chat-completions)
  documents `https://api.x.ai/v1` and `grok-4.7`.
- [Groq compatibility](https://console.groq.com/docs/openai) documents
  `https://api.groq.com/openai/v1`.
- [Groq GPT OSS 120B](https://console.groq.com/docs/model/openai/gpt-oss-120b)
  supports JSON object mode and is the independent Groq default.

## Validation results

- Prisma Client generation/schema validation passed; no live database migration
  was run. The additive enum/confirmation migration must be applied on deployment.
- Backend: 123 test files / 2,287 tests passed; 9 external integration suites /
  84 tests skipped because their services are not configured locally.
- Frontend: all 32 test files / 267 tests passed. Vault UI tests cover each
  provider's submitted value and re-saving ambiguous existing keys.
- All 159 offline benchmark tests passed, including the compiled Groq adapter's
  environment isolation. No real keys were used and no paid API calls were made.
- Backend TypeScript and frontend Next.js production builds passed. ESLint passed
  for both changed vault UI files. Production Compose was parsed with YAML merge
  support to verify the API and worker share the correct separate defaults.
- Routing tests cover SDK destination/model/usage, cancellation and zero SDK
  retries; invalid endpoints fail before client creation. Shared provider suites
  also exercise Groq output bounds, evidence checks, refusal/truncation handling
  and prompt budgets. Worker tests verify Groq metadata and pre-SDK blocking of
  unconfirmed old keys.
