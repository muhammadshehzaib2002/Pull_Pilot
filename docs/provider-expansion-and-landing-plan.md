# DeepSeek/Ollama configuration and truthful landing content

## Scope and plan

1. Add separate `DEEPSEEK` and `OLLAMA` provider identities, factory adapters,
   model/endpoint/prompt-budget settings, usage accounting and review metadata.
   Reuse the established JSON validation, evidence checks, cancellation, bounded
   output and zero SDK retries. Keep DeepSeek keys on its official HTTPS API.
2. Make Ollama's endpoint/model deployment settings only; requests cannot supply
   arbitrary URLs. Support keyless local Ollama with an encrypted empty credential
   and an SDK placeholder, plus optional authentication for an operator's gateway.
   Explain server-side connectivity and the need to install/pull a model. Never
   imply hosted users' laptops are reachable or that every model is compatible.
3. Extend the database enum, vault API/UI, environment examples, production
   Compose and benchmark configuration. Preserve owner/provider-bound encryption.
4. Use one frontend provider catalog for the vault and public provider list.
   Describe supported integrations rather than inventing model generations or
   model speed/quality rankings. State cloud-key/local-server setup requirements.
5. Remove fabricated testimonials, reviews, statistics, latency/star counters,
   guaranteed correctness/speed, unsupported GitLab, one-click patch and team
   capability promises. Label demonstration data and controls as examples. Replace
   unsourced competitor assertions with a factual product workflow/limitations
   section. Correct footer links, metadata and structured data as well as body copy.
6. Test both adapters, keyless Ollama saves/loads, routing/authentication,
   per-provider budgets/usage, shared review protections and public claims. Run
   backend/frontend tests and builds, relevant lint and offline benchmarks, then
   review, commit, push to GitHub and verify the remote commit.

## Configuration and rollout

Apply `20261028000000_deepseek_ollama` before starting the updated backend/worker
and frontend. No existing vault provider is renamed and no key rewrap is needed
for this enum extension. Earlier Grok-confirmation and owner-binding rollout
requirements still apply. Keep `ENCRYPTION_KEY` unchanged.

DeepSeek: set `DEEPSEEK_MODEL` (default `deepseek-flash`),
`DEEPSEEK_BASE_URL=https://api.deepseek.com/v1`, and optionally
`DEEPSEEK_MAX_PROMPT_BYTES`; select DeepSeek in the vault and save its key.

Ollama: run an Ollama server reachable **from the API/worker**, pull the selected
model (default `qwen2.5-coder:7b`), and set `OLLAMA_BASE_URL` with `/v1`,
`OLLAMA_MODEL`, and optionally `OLLAMA_MAX_PROMPT_BYTES`. Native development uses
`http://127.0.0.1:11434/v1`; Compose uses
`http://host.docker.internal:11434/v1` with a host-gateway mapping. The operator
must make the server listen on an interface reachable by containers and restrict
it to trusted clients. The browser does not call Ollama. A cloud/gateway endpoint
may need a credential; ordinary local Ollama does not. Model availability,
hardware, context capacity and JSON-following quality depend on the installation.

No real credentials, paid API requests, production migration, or model downloads
are needed to implement or test this change.

## Official references

- [DeepSeek JSON output](https://api-docs.deepseek.com/guides/json_mode/)
- [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)
- [Ollama qwen2.5-coder:7b](https://ollama.com/library/qwen2.5-coder:7b)

## Validation results

- Prisma Client generation/schema validation and both production builds passed.
  No database migration was applied to a live database.
- All 124 backend test files / 2,409 tests passed; 9 external integration suites /
  84 tests skipped because their services are not configured locally.
- All 34 frontend test files / 273 tests passed. Public-page and metadata tests
  check supported integrations, setup requirements, demo labeling, lack of
  fabricated endorsements and corrected linked pricing claims.
- All 159 offline benchmark tests passed. The compiled environment-isolation
  test also passed with both new adapters included.
- ESLint passed for every changed frontend source/test file, with no warnings.
- A local production preview was inspected in the browser: readable hero/setup
  text, the real provider list and feature cards were verified. The temporary
  preview server/tab were closed afterward.
- No real API keys, paid provider requests or model downloads were used. Local
  model hardware, installed model availability and live provider access remain
  deployment checks. Ollama is an integration with an existing server, not a
  bundled installation or a guarantee for every model.
