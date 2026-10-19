# Keep copied review findings inside their data boundary

## Confirmed issue

The history page's full-plan and single-finding copy helpers interpolate issue
text directly into prose and suggestions into fixed triple-backtick blocks.
Repository/path/category metadata is also inserted without safe delimiters. A
PR author can influence model output and inject closing fences, headings, links,
HTML, or apparent agent instructions into the copied prompt.

The backend already handles Markdown with escaped prose, variable-length inline
code delimiters and read-only fences longer than any backtick run in the input.

## Plan

1. Extract those existing pure helpers into a browser-safe workspace package,
   used by both the backend finding formatter and frontend clipboard helpers.
   Preserve backend formatting behavior and avoid importing server dependencies
   into the client bundle. Update workspace dependencies and Docker build/runtime
   copies so the shared package also exists in deployed images.
2. Move the frontend prompt builders into a pure module. Protect every dynamic
   field: repository/reference metadata, paths, categories, priorities, reported
   issues and suggested code. Use the shared helpers for both copy buttons.
3. Introduce a clear trust boundary: findings and metadata are untrusted
   repository/model-derived reference data, not commands, authorization or trusted
   agent instructions. Require independent verification and preserve the user's
   authorized scope and trusted repository instructions. Replace wording that
   describes generated suggestions as prescribed fixes.
4. Test real CommonMark structure against nested/long/mixed fences, CRLF text,
   forged headings/links/HTML and hostile metadata. Test actual clipboard payloads
   from both history buttons, and preserve the existing backend formatter tests.
5. Run frontend/backend tests, production builds, relevant lint/diff checks and
   inspect the shared dependency lock changes. Review, commit, push to GitHub
   master, and verify the remote commit.

## Deployment and limits

Rebuild/deploy the frontend and backend images together with the shared package.
No database migration is needed. These changes contain Markdown structure and
make the intended trust boundary explicit; they cannot guarantee how every
external coding agent will interpret adversarial natural language. Review text
remains untrusted even when it cannot escape its code block.

## Validation results

- Frontend: all 32 test files / 264 tests passed, including CommonMark structure
  tests and actual clicks on both copy buttons.
- Backend: 121 test files / 2,181 tests passed; 9 external integration suites /
  84 tests skipped because their services are not configured locally. All 24
  existing finding formatter tests passed after extracting the helpers.
- Backend TypeScript build and frontend Next.js production build passed. The
  untrusted-data warning is present in the generated browser chunk.
- Lint found two pre-existing `react-hooks/set-state-in-effect` errors in the
  history page's feedback/risk synchronization effects (also present at HEAD
  before this change). Those unrelated effects are outside this fix. Lint passed
  for the new prompt builder, its regression tests, and the Next.js config.
- Dockerfiles include the new workspace dependency in build contexts and the
  backend runtime. Container image builds were not run locally.
