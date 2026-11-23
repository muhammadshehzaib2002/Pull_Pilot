# PR chat: ask Pull Pilot in pull request comments

People working on a pull request can ask Pull Pilot about its findings, or about
the change itself, from GitHub comments. Pull Pilot replies in the same place: in
the review-comment thread or in the PR conversation.

## What it can do

| You write | Pull Pilot does |
| --- | --- |
| `@pullpilot why is this a problem?` / `how do I fix it?` (in a finding's thread) | **Explains** the finding: impact, cause and a read-only fix example. |
| `@pullpilot can you re-check this? the input is validated in middleware` | **Re-checks** the finding against the PR's current head commit and says whether it *still stands*, *no longer stands* or there is *not enough evidence*. |
| `@pullpilot this is a false positive` / `not useful` / `intended behaviour` (in a finding's thread) | **Records feedback** through the existing History-page feedback service (`REJECTED` plus a reason), then confirms in the reply. |
| `@pullpilot what does this PR change in the auth flow?` (anywhere in the PR) | **Answers a question** about the change, using the diff and Pull Pilot's latest findings on the PR. |
| Anything else (approve the PR, change settings, look at another repo …) | Says it cannot do that. |

The model chooses one of these intents and returns a fixed JSON shape. The server
validates it and renders the reply itself. Nothing the model writes can trigger an
action other than the feedback record described below.

## Triggers

- A **new** PR conversation comment (`issue_comment`) or review comment
  (`pull_request_review_comment`) that mentions `@pullpilot`. The GitHub App slug
  (`GITHUB_APP_SLUG`, for example `@my-pull-pilot`) works too. Mentions inside
  quoted lines (`> …`) and code are ignored, so quoting an earlier exchange never
  triggers a new answer.
- A **question** (text containing `?`) posted as a reply in the thread of one of
  Pull Pilot's own delivered inline comments, even without a mention. Plain
  replies with no question ("fixed, thanks") are not answered; the reply-learning
  feature handles those.
- Feedback is recorded only from an explicit `@pullpilot` mention whose own text
  says the finding is wrong or not useful (for example "false positive", "not a
  bug", "not useful", "noise", "intended", "duplicate", "out of scope").
  The model's classification alone is never enough.

**Not triggered by:**
- Edited or deleted comments. An edit does not produce a second answer. If a
  comment is deleted or edited to remove the mention before the worker reaches
  it, the worker skips it.
- Comments on plain issues or on closed or merged pull requests.
- Bots, GitHub Apps and Pull Pilot itself. This covers comments by `Bot`
  accounts and `[bot]` logins, comments created through a GitHub App, comments
  carrying Pull Pilot's reply or review markers, and comments by Pull Pilot's own
  posting identity, which also covers the personal-access-token fallback. This
  prevents reply loops.

## Who gets an answer

The worker checks with GitHub before it uses any AI key:

- the **pull request author**, or
- a user whose effective repository role (including team and organization
  grants) is **write, maintain or admin**.

Anyone else is ignored silently, and no reply is posted. Recording feedback needs
write, maintain or admin access. A PR author with only read access can ask
questions but cannot mark findings, so an outside contributor cannot suppress
findings on their own pull request.

The repository must be connected and active in Pull Pilot, with consistent
ownership (the same tenant checks as reviews). The worker re-verifies the
repository owner's access, as reviews do before posting, at the start and again
right before posting.

## Limits

| Limit | Default | Setting |
| --- | --- | --- |
| Accepted questions per pull request per day | 20 | `REVIEW_CHAT_MAX_REPLIES_PER_PR` (1–1000) |
| Accepted questions per repository per day | 100 | `REVIEW_CHAT_MAX_REPLIES_PER_REPO` (1–10000) |
| Model requests per answer | 1 (3 with read-only tools) | fixed |
| Tool calls per answer | 6, at most 16 KB of tool output | fixed |
| Time per answer | 150 s | fixed |
| Question length sent to the model | 2,000 characters | fixed |

Only comments from people who could be answered count towards these limits: GitHub must mark the
commenter as the repository's owner, a member or a collaborator, or they must be the pull request's author.
Anyone else is ignored before counting, so strangers on a public repository cannot use up the limits and
lock the team out. (Write access is still checked with GitHub before each answer.)

When a pull request first goes over its daily limit, Pull Pilot posts one notice
and then stays silent until the window resets. Prompts are fitted to the same
provider prompt-byte budget as reviews (`AI_MAX_PROMPT_BYTES` /
`<PROVIDER>_MAX_PROMPT_BYTES`). With tools, the same 32 KB reserve is kept for
tool schemas and results. Optional context (thread history, nearby source, diff,
PR description, earlier findings) is dropped whole when it does not fit. If the
question and the finding alone do not fit, Pull Pilot replies that the question
needs too much context.

## What the model sees

All of it is wrapped in randomly delimited `UNTRUSTED` blocks and treated as
data, never as instructions:

- the question, without quotes, code and the mention;
- for a finding thread: the finding, up to six earlier thread comments, the PR
  diff for that file, and about 80 lines of the file around the finding at the
  PR head;
- for a conversation comment: the PR diff (up to 24 KB) and Pull Pilot's latest
  completed findings on the PR;
- the PR title and description.

The diff honours the repository's `.aipr.yml` ignore list. Source is read through
the same filters as investigation, so secret-looking, hidden, ignored and
oversized files are never read. Trusted facts, such as the requester's role,
whether feedback and tools are available and the commit SHAs, are stated only in
the system prompt.

### Re-check with read-only tools

Unless the deployment sets `REVIEW_INVESTIGATION_ENABLED=false` (file reading is
on by default, as for reviews), the repository has `context.enabled`, and the
provider supports tools, the model may call
`find_files`, `search_code` and `read_file`. These are the review's investigation
tools, pinned to the PR's head commit in this repository. There is no shell, no
writing, no URL fetching and no other repository or ref, and tool output is
untrusted data. Without tools, the re-check uses the diff and nearby source only,
and the reply says so.

## Replies

Replies are plain, escaped text: no links, images, HTML, headings or
`@mentions` from the model, so a reply cannot ping people or embed tracking
content. A code example is shown in a read-only `text` block, never as a GitHub
suggestion. Known credential formats are redacted before posting.

Errors produce fixed messages, such as "no AI key saved", "the saved key could
not be used", "provider busy", "too much context" or "could not answer". A reply
never contains provider error text, keys or upstream response bodies.

Every reply ends with a hidden `<!-- pullpilot-chat:v1 -->` marker, which Pull
Pilot uses to recognise and ignore its own replies.

## Idempotency

- The webhook claims each comment ID in Redis (30 days) before queueing. A
  redelivered webhook gets `DUPLICATE` and is not answered again. If queueing
  fails, the claim is released, so GitHub's redelivery can retry.
- The job runs once (BullMQ `attempts: 1`), and the worker claims a second
  "posted" key right before posting. A retried or duplicated job never posts a
  second reply. A post whose result is unconfirmed is not retried.
- The queue payload contains identifiers only. The worker re-reads the comment
  from GitHub, and no comment text, prompt or answer is stored in Redis or the
  database.

## Feedback

A recorded "false positive" (or another reason) is the same `REJECTED`
feedback that the History page writes: the same occurrence, revision checks
and audit event. The note says which GitHub user marked it, from which PR.
Feedback is stored for the repository owner's account, which is the feedback
service's tenant boundary, after the requester's write access has been verified
against GitHub. Later reviews use it in the same way as dashboard feedback, which
means only when historical intelligence or feedback adaptation is enabled for the
repository.

Feedback can be recorded only for confirmed findings with a stored occurrence
that are still within history retention. For "Please check" findings, superseded
reviews and expired history, the reply says feedback could not be recorded and
points to the History page.

## Settings

| Setting | Where | Effect |
| --- | --- | --- |
| `REVIEW_CHAT_ENABLED` | API and worker env | Default `true`. `false` turns chat off. Any other value fails closed, like the other `REVIEW_*_ENABLED` settings: the webhook returns 500 and the worker job fails. |
| `REVIEW_CHAT_MAX_REPLIES_PER_PR`, `REVIEW_CHAT_MAX_REPLIES_PER_REPO` | API env | Daily caps described above. Invalid values fail closed. |
| `GITHUB_APP_SLUG` | API and worker env | Adds `@<slug>` as a second handle. |
| `REVIEW_INVESTIGATION_ENABLED` | worker env | Read-only tools for answers and re-checks, as for reviews (default on; `false` turns them off; an invalid value leaves chat without tools). |
| `chat: false` in `.aipr.yml` | repository, read at the PR's base commit | Opts one repository out. A PR cannot change this for itself. |

The provider and model are the repository owner's vault settings, exactly as for
reviews (`OPENAI_MODEL`, `GEMINI_MODEL`, `CLAUDE_MODEL` and so on). Answers use the
owner's own AI key.

## Deploy

1. Deploy the API (`backend`) and the `worker` together. The worker consumes the
   new `pr-chat-queue`. No database migration is needed.
2. In the GitHub App settings, under **Subscribe to events**, enable
   **Issue comment** and **Pull request review comment**. The existing
   permissions (Pull requests: Read & write, Contents: Read-only, Metadata:
   Read-only) cover reading comments and replying. If GitHub does not offer the
   Issue comment event, also grant **Issues: Read-only**. Each installation owner
   must accept the updated permissions or events.
3. Optionally set `REVIEW_CHAT_ENABLED`, the caps and `GITHUB_APP_SLUG` in
   `.env.prod`, then recreate the API and worker containers.
4. Smoke test: on a PR that Pull Pilot reviewed, reply `@pullpilot why is this a
   problem?` under a finding, and check that the answer appears in the thread.
   Check `docker compose -f docker-compose.prod.yml logs worker` for `PR chat job finished` with
   `status: 'ANSWERED'`. Logs contain identifiers and reason codes only.

Repositories connected through a separate per-repository webhook (the legacy
token mode) receive only `pull_request` and `push` events. Add the two comment
events to that webhook manually if chat is wanted there.

## Not yet supported

- **GitLab merge requests.** Pull Pilot has no GitLab webhook or comment
  integration yet; GitLab support is the CI template, which writes a report
  only. Chat is GitHub-only.
- Answers on closed or merged pull requests, follow-up actions (for example
  "apply the fix"), and re-running a review from a comment.
