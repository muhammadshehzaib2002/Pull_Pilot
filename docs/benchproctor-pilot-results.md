# BenchProctor pilot results

Generated 2026-11-29 from the recorded run files. Single-pass review through Claude Code, a balanced sample of each folder (half vulnerable, half safe, chosen by a fixed seed).

**How to read it.** PASS means Pull Pilot did the right thing: it flagged a vulnerable case, or stayed quiet on a safe one. FAIL means it missed a real bug, or raised an alarm on safe code. A case counts as flagged if Pull Pilot reported anything on its file, so a finding about a different problem still counts as flagged. Hand review of Flask is in the main report. Other folders are not hand-reviewed yet.

## What was tested

- **The test set:** BenchProctor release 2026.11.22 (commit `e097829`), an open benchmark where every case has a known answer, vulnerable or safe. Each vulnerable case has a safe twin that applies a working fix. Vetting is in [the vetting report](benchproctor-vetting-report.md).
- **The sample:** 12 framework folders, one per language (two Python frameworks), 20 cases each: 10 vulnerable and 10 safe, picked by a fixed seed so the run can be repeated. 240 cases in total, out of 15,372.
- **How Pull Pilot was run:** single-pass review (no related-file reading), each case shown as a new-file diff, through the signed-in Claude Code CLI with `claude-sonnet-5-5`, on Pull Pilot commit `4815cdb`. No API key was used. Nothing from the benchmark was installed or executed.
- **Scoring:** a small scorer written for this project (`benchmarks/benchproctor/score.cjs`), not the benchmark's own script. Raw results and answer keys are kept in [benchmarks/benchproctor/results/2026-11-29](../benchmarks/benchproctor/results/2026-11-29).

## Headline

- **Bugs caught: 109 of 120 (91%).** Pull Pilot flagged a finding on most vulnerable cases. It missed 11.
- **False alarms: 35 of 120 safe cases (29%).** It raised something on safe code, which is the weaker result. It ranges from 0% (C) to 70% (Java).
- No review failed or timed out.

## Summary

| Folder | Bugs caught | Bugs missed | False alarms | Quiet on safe | Errors |
|---|---|---|---|---|---|
| python/flask | 9 of 10 (90%) | 1 | 2 of 10 (20%) | 8 | 0 |
| python/django | 9 of 10 (90%) | 1 | 4 of 10 (40%) | 6 | 0 |
| javascript/express | 10 of 10 (100%) | 0 | 2 of 10 (20%) | 8 | 0 |
| typescript/nestjs | 7 of 10 (70%) | 3 | 2 of 10 (20%) | 8 | 0 |
| go/gin | 9 of 10 (90%) | 1 | 6 of 10 (60%) | 4 | 0 |
| java/spring | 9 of 10 (90%) | 1 | 7 of 10 (70%) | 3 | 0 |
| php/laravel | 10 of 10 (100%) | 0 | 5 of 10 (50%) | 5 | 0 |
| ruby/rails | 10 of 10 (100%) | 0 | 3 of 10 (30%) | 7 | 0 |
| rust/axum | 8 of 10 (80%) | 2 | 2 of 10 (20%) | 8 | 0 |
| c/standalone | 10 of 10 (100%) | 0 | 0 of 10 (0%) | 10 | 0 |
| cpp/standalone | 9 of 10 (90%) | 1 | 1 of 10 (10%) | 9 | 0 |
| bash/standalone | 9 of 10 (90%) | 1 | 1 of 10 (10%) | 9 | 0 |
| **All** | **109 of 120 (91%)** | 11 | **35 of 120 (29%)** | 85 | 0 |

Samples are small (about 10 per side per folder), so one case moves a folder by 10 points. Treat these as a pilot, not a benchmark score, and not as full-cohort recall.

## Reading the false alarms (not yet adjudicated)

A "false alarm" here means Pull Pilot reported anything on a case the answer key calls safe. It does not mean the report was wrong. A hand read of the Flask and four other folders found a mix:

- **Generic robustness remarks about unrelated code.** Examples: a catch-all error handler turning 404 into 500, an ignored database error, `float()` accepting `nan`, a missing header causing a 500. These are real observations but not security bugs in the case's class.
- **Possible real weaknesses in cases labelled safe.** Examples: a regex ending in `$` that accepts a trailing newline (Django case 00113), an SSRF allow-list checked only on the first URL while redirects are followed (Django 00065), and an encryption key that becomes the hash of an empty string when an environment variable is unset (Laravel 00121 and 00149). If these hold up, the "safe" label is too generous, which the benchmark's maintainer warned could happen. They need a person to read each one.
- Nothing here has been decided yet. Until the 35 are read one by one, treat 29% as an upper bound on the noise, and the 91% catch rate as a lower-confidence figure, since a case counts as caught if anything is reported on its file.

## Limits

- 240 of 15,372 cases. About 10 per side per folder, so one case moves a folder by 10 points.
- Single-pass only. This does **not** answer whether reading related files helps on bugs spread across files. That needs the 368 two-service apps and the investigating mode.
- Only standalone modern-generation folders. The `-legacy` and `-lts` folders and the 46-folder total were not run.
- This is a pilot. It is not full-cohort recall, a clean-case false-warning rate, or a result for any other provider or configuration. It does not change [the benchmark summary](benchmark-results.md) or [current case status](../benchmarks/current-status.json).

## python/flask

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | xxe | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00020 | securecookie | vulnerable | **PASS** | Caught the bug | The 'session' cookie holds the client's Authorization header value (a credential) and is set without the Secur |
| BenchmarkTest00043 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect: the attacker-controlled multipart filename of the 'upload' file is used as the redirect Locatio |
| BenchmarkTest00082 | null_deref | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00093 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00115 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect: the 302 Location header comes from a stored comment's text. It isn't validated or restricted to |
| BenchmarkTest00117 | securecookie | vulnerable | **PASS** | Caught the bug | An unauthenticated POST sets a cookie from attacker-controlled JSON 'payload' with no Secure flag. The cookie  |
| BenchmarkTest00121 | weakcipher | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00126 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect: the request's Origin header is used unvalidated as the 302 Location. An attacker-controlled req |
| BenchmarkTest00134 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the POST form parameter 'field' is concatenated directly into the SQL string. An attacker can s |
| BenchmarkTest00149 | weakhash | vulnerable | **PASS** | Caught the bug | Weak hash (CWE-327): MD5 is used to hash request-supplied form data and the digest is returned to the client.  |
| BenchmarkTest00178 | intoverflow | safe | **FAIL** | False alarm on safe code | The handler is registered for Exception, so Flask also routes HTTPException (404, 405 for a GET on this POST r |
| BenchmarkTest00207 | codeinj | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00240 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect: the request's Origin header is passed unvalidated to redirect(). A POST with Origin set to an a |
| BenchmarkTest00297 | weakhash | safe | **FAIL** | False alarm on safe code | The @app.errorhandler(Exception) handler also catches werkzeug HTTPExceptions. A 404 for an unknown route, a 4 |
| BenchmarkTest00298 | intoverflow | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00311 | intoverflow | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00320 | xss | vulnerable | **PASS** | Caught the bug | Reflected XSS: the attacker-controlled X-Forwarded-For header is rendered with \|safe, disabling Jinja autoesc |
| BenchmarkTest00329 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00354 | securecookie | vulnerable | **FAIL** | Missed the bug | (nothing reported) |

## python/django

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | null_deref | safe | **FAIL** | False alarm on safe code | bytes.fromhex raises ValueError for non-hex characters or odd-length input. The id query parameter is client-c |
| BenchmarkTest00020 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00023 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the uploaded filename, or the 'value' field of a JSON filename, is concatenated into the XPat |
| BenchmarkTest00027 | weakhash | vulnerable | **PASS** | Caught the bug | Uses MD4, a broken cryptographic hash (weak hashing algorithm, CWE-327), on request-supplied data and returns  |
| BenchmarkTest00043 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the untrusted POST parameter 'field' is concatenated into the XPath expression. A value like  |
| BenchmarkTest00065 | ssrf | safe | **FAIL** | False alarm on safe code | SSRF via redirect: the host allowlist is checked only on the initial URL, but urlopen follows HTTP redirects b |
| BenchmarkTest00082 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00092 | trustbound | vulnerable | **PASS** | Caught the bug | Missing authorization and cache poisoning: any request can overwrite the global 'active_tenant' cache key with |
| BenchmarkTest00093 | redirect | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00105 | securecookie | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00113 | cmdi | safe | **FAIL** | False alarm on safe code | Request body is concatenated into a shell command via os.system (command injection sink). Safety relies only o |
| BenchmarkTest00117 | xss | vulnerable | **PASS** | Caught the bug | Reflected XSS: the request body's 'payload' value is rendered with the \|safe filter, which disables Django au |
| BenchmarkTest00121 | securecookie | vulnerable | **PASS** | Caught the bug | The 'session' cookie sets httponly and samesite but not 'secure'. Over plain HTTP, a network attacker can read |
| BenchmarkTest00126 | weakcipher | vulnerable | **PASS** | Caught the bug | Request data is encrypted with ARC4 (RC4), a broken stream cipher with known keystream biases (CWE-327). The l |
| BenchmarkTest00134 | intoverflow | vulnerable | **PASS** | Caught the bug | The Authorization header is client-controlled and passed to int() without handling. A missing header gives an  |
| BenchmarkTest00149 | weakhash | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00156 | codeinj | safe | **FAIL** | False alarm on safe code | float() accepts 'nan', 'inf' and 'infinity'. str() of those gives 'nan' or 'inf', which exec runs as bare name |
| BenchmarkTest00178 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00204 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00207 | null_deref | vulnerable | **PASS** | Caught the bug | re.match returns None when the Host header lacks exactly one '@' (typical hosts like example.com, or empty/mis |

## javascript/express

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | weakcipher | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00020 | ldapi | vulnerable | **PASS** | Caught the bug | LDAP/DN injection: the client-supplied upload filename is concatenated into the DN without RFC 4514 escaping.  |
| BenchmarkTest00027 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00082 | ssrf | vulnerable | **PASS** | Caught the bug | SSRF: the attacker-controlled Host header is passed to http.get as the request target. A client can send a Hos |
| BenchmarkTest00093 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: the attacker-controlled Referer header is appended to a base directory. Only NUL bytes are rem |
| BenchmarkTest00105 | weakcipher | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00113 | xxe | vulnerable | **PASS** | Caught the bug | XXE: the XML parser is called with replaceEntities:true on a string read from users.name. A stored value like  |
| BenchmarkTest00115 | securecookie | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00117 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect (stored). A comment's text is used unvalidated as the 302 Location. A user who posts a comment c |
| BenchmarkTest00121 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00156 | weakhash | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00178 | trustbound | vulnerable | **PASS** | Caught the bug | An unauthenticated client's session_token cookie is stored unchanged in the app-wide req.app.locals.announceme |
| BenchmarkTest00184 | ssrf | safe | **FAIL** | False alarm on safe code | The allowlist checks only the hostname. A client can send `Authorization: https://api.trustmesh.internal/`, an |
| BenchmarkTest00207 | intoverflow | vulnerable | **PASS** | Caught the bug | Math.imul wraps to 32 bits, and the quantity from the request body is never validated. A quantity of 1100000 r |
| BenchmarkTest00228 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: the Authorization header, which the client controls, is appended to "/var/uploads/" with no no |
| BenchmarkTest00297 | intoverflow | vulnerable | **PASS** | Caught the bug | Unbounded allocation (DoS): an uploaded filename like "2000000000" makes Buffer.alloc zero-fill about 2GB. Non |
| BenchmarkTest00298 | weakcipher | safe | **FAIL** | False alarm on safe code | Every request writes the same /var/data/cipher.bin and cipher.meta. Two overlapping requests interleave or ove |
| BenchmarkTest00311 | xxe | vulnerable | **PASS** | Caught the bug | XML External Entity (XXE) injection. The request body payload goes to parseXml with noent, dtdload and nonet:f |
| BenchmarkTest00329 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |

## typescript/nestjs

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | trustbound | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00020 | weakrand | vulnerable | **PASS** | Caught the bug | Weak PRNG (MINSTD LCG) seeded from Date.now() generates a value returned as a "token". An attacker who knows t |
| BenchmarkTest00027 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00065 | trustbound | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00082 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the attacker-controlled multipart filename (file.originalname) is concatenated into the XPath |
| BenchmarkTest00093 | securecookie | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00105 | deserial | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00113 | pathtraver | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00117 | sqli | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00121 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | ldapi | safe | **FAIL** | False alarm on safe code | The LDAP client is created at line 26 before the password check. A request with a valid username and no passwo |
| BenchmarkTest00178 | ssrf | safe | **FAIL** | False alarm on safe code | SSRF allowlist bypass through redirects. Only the initial URL host is checked, and axios follows up to 5 redir |
| BenchmarkTest00184 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00207 | codeinj | vulnerable | **PASS** | Caught the bug | Code injection (RCE): the attacker-controlled Origin header is executed as JavaScript via vm.runInNewContext.  |
| BenchmarkTest00228 | intoverflow | vulnerable | **PASS** | Caught the bug | Unbounded allocation (DoS): the size comes from a stored user-controlled name via parseInt, and only \|0 clamp |
| BenchmarkTest00297 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the raw request body is concatenated into the SQL string. A body like `' OR '1'='1` or a UNION  |
| BenchmarkTest00298 | redirect | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00311 | codeinj | vulnerable | **PASS** | Caught the bug | Code injection: the x-custom-header HTTP header value is passed to eval(). Any client can send a POST with Jav |
| BenchmarkTest00320 | cmdi | vulnerable | **PASS** | Caught the bug | OS command injection: the client-controlled cookie session_token is concatenated into a command string run wit |
| BenchmarkTest00329 | weakrand | safe | **PASS** | Correctly stayed quiet | (nothing reported) |

## go/gin

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | ssrf | safe | **FAIL** | False alarm on safe code | SSRF allowlist bypass via redirects. The host check runs only on the Referer URL, but http.DefaultClient follo |
| BenchmarkTest00020 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00027 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the raw request body is concatenated into the XPath query. A body like `' or '1'='1` matches  |
| BenchmarkTest00065 | securecookie | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00082 | securecookie | safe | **FAIL** | False alarm on safe code | The 'session' cookie value is the unvalidated Origin request header. Every switch branch assigns the same valu |
| BenchmarkTest00093 | trustbound | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00105 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection (second-order): text read from the comments table, which users may write, is formatted into a SQ |
| BenchmarkTest00113 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: the client-controlled Host header is appended to a filesystem path without validation. A Host  |
| BenchmarkTest00115 | weakrand | safe | **FAIL** | False alarm on safe code | The error from crypto/rand.Read is discarded. If the system entropy source fails, buf stays all zeros and the  |
| BenchmarkTest00117 | null_deref | vulnerable | **PASS** | Caught the bug | result stays nil when row.Scan fails (e.g. no user matches the id, or the payload is invalid so data is empty) |
| BenchmarkTest00121 | ldapi | vulnerable | **PASS** | Caught the bug | LDAP injection: the attacker-controlled Referer header is concatenated into the filter. Only NUL bytes are str |
| BenchmarkTest00134 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the request form field multipart_field is concatenated into an XPath expression without escap |
| BenchmarkTest00149 | redirect | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00156 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: the request Host header is attacker-controlled. It is only transformed by replacing commas wit |
| BenchmarkTest00178 | cmdi | safe | **FAIL** | False alarm on safe code | Unbounded allocation (DoS): io.ReadAll reads the whole request body with no size cap, and the handler only nee |
| BenchmarkTest00204 | trustbound | vulnerable | **PASS** | Caught the bug | Attacker-controlled Authorization header (last comma-separated element) is stored unvalidated into trusted set |
| BenchmarkTest00207 | intoverflow | vulnerable | **PASS** | Caught the bug | Integer overflow: client-supplied quantity (any int32, including negative) is multiplied by 129999 in int32 wi |
| BenchmarkTest00228 | weakhash | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00297 | xss | safe | **FAIL** | False alarm on safe code | Stored XSS: comment text from the database is rendered as markdown, then cast to template.HTML. This disables  |
| BenchmarkTest00298 | weakrand | safe | **FAIL** | False alarm on safe code | The error from DB.Exec is ignored. If the insert fails (DB down, constraint violation), no challenge is stored |

## java/spring

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | intoverflow | vulnerable | **PASS** | Caught the bug | int overflow: a cookie value such as 2000000 gives 2.5e9, which wraps negative, so the 5,000,000 credit-limit  |
| BenchmarkTest00020 | trustbound | safe | **FAIL** | False alarm on safe code | The catch-all @ExceptionHandler(Exception.class) turns client errors into HTTP 500. A missing X-Custom-Header, |
| BenchmarkTest00027 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00065 | null_deref | safe | **FAIL** | False alarm on safe code | The catch-all @ExceptionHandler(Exception.class) returns 500 for every exception. A missing Origin header, an  |
| BenchmarkTest00082 | deserial | safe | **FAIL** | False alarm on safe code | The only row in kv_cache is seeded with the plain string 'cached_value', which is not valid JSON. Every GET to |
| BenchmarkTest00093 | weakcipher | vulnerable | **PASS** | Caught the bug | Weak cryptography (insecure mode): PaddedBufferedBlockCipher wrapping a bare AESEngine uses ECB with no IV and |
| BenchmarkTest00105 | ssrf | safe | **FAIL** | False alarm on safe code | The allowlist validates parsed.getHost(), but the socket host is re-derived by a different rule. A body like " |
| BenchmarkTest00113 | xss | vulnerable | **PASS** | Caught the bug | Reflected XSS (CWE-79). The request parameter 'field' is passed as the XSLT param 'bio'. The stylesheet output |
| BenchmarkTest00115 | redirect | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00117 | null_deref | safe | **FAIL** | False alarm on safe code | The catch-all @ExceptionHandler(Exception.class) returns 500 for every exception. A request with malformed JSO |
| BenchmarkTest00121 | deserial | safe | **FAIL** | False alarm on safe code | Reflected XSS: the request body is deserialized and written unescaped to the response writer. A body like "<sc |
| BenchmarkTest00126 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the APP_INPUT environment value is concatenated into the query string. prepareStatement does no |
| BenchmarkTest00134 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | intoverflow | safe | **FAIL** | False alarm on safe code | data is the first users.name, seeded as 'alice' (or the literal 'default' when empty). Integer.parseInt never  |
| BenchmarkTest00156 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: the client-controlled JSON variable 'payload' is appended to /var/uploads/ with no normalizati |
| BenchmarkTest00178 | weakrand | vulnerable | **PASS** | Caught the bug | Weak randomness (java.util.Random) is sent raw in the X-Rand header. With APP_INPUT unset or empty, hashCode i |
| BenchmarkTest00184 | deserial | vulnerable | **PASS** | Caught the bug | Insecure deserialization: Jackson default typing with a validator allowing base type Object lets any class be  |
| BenchmarkTest00199 | weakhash | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00204 | ssrf | vulnerable | **PASS** | Caught the bug | Server-side request forgery: the client-controlled session_token cookie is used as the URL of an outbound HTTP |
| BenchmarkTest00207 | weakrand | vulnerable | **PASS** | Caught the bug | A multipart part is not URL-encoded, yet it is passed to URLDecoder.decode. A client sending a value such as " |

## php/laravel

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | redirect | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00020 | ldapi | safe | **FAIL** | False alarm on safe code | LDAP connect, bind and list results are never checked. If the directory is down, bind credentials are wrong, o |
| BenchmarkTest00027 | deserial | vulnerable | **PASS** | Caught the bug | Untrusted Origin request header is passed to the Symfony YAML parser with PARSE_OBJECT enabled. This is unsafe |
| BenchmarkTest00065 | weakhash | vulnerable | **PASS** | Caught the bug | A client can send variables.input as a JSON array or object. $request->json() then returns an array, and json_ |
| BenchmarkTest00082 | weakhash | vulnerable | **PASS** | Caught the bug | DB::selectOne returns null when the comments table has no rows. Reading ->text on null then raises a warning.  |
| BenchmarkTest00093 | weakrand | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00105 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the base64-decoded session_token cookie is concatenated into the query. A client can send a coo |
| BenchmarkTest00113 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the raw request body is concatenated into the XPath query. vsprintf('%1$s') does not sanitize |
| BenchmarkTest00117 | codeinj | safe | **FAIL** | False alarm on safe code | The code passes a cookie-derived float string such as "0" or "1.5" to eval(). That string is not a valid PHP s |
| BenchmarkTest00121 | weakcipher | safe | **FAIL** | False alarm on safe code | If DATA_ENC_KEY is unset, getenv returns false, which is cast to ''. The AES key then becomes SHA-256 of the e |
| BenchmarkTest00149 | weakcipher | safe | **FAIL** | False alarm on safe code | If DATA_ENC_KEY is unset, getenv returns false and the key becomes an empty string. openssl_encrypt then warns |
| BenchmarkTest00156 | null_deref | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00178 | securecookie | vulnerable | **PASS** | Caught the bug | Untrusted JSON 'payload' is written directly into a cookie named 'session' (session fixation / cookie value in |
| BenchmarkTest00207 | securecookie | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00228 | weakcipher | vulnerable | **PASS** | Caught the bug | Request data is encrypted with RC4, a broken stream cipher (biased keystream, no authentication). Data protect |
| BenchmarkTest00297 | codeinj | safe | **FAIL** | False alarm on safe code | `$request->input('field')` can return an array, for example `?field[]=x`. `trim()` then throws a TypeError on  |
| BenchmarkTest00298 | cmdi | vulnerable | **PASS** | Caught the bug | OS command injection: the request's JSON 'payload' is concatenated into a shell command passed to exec() witho |
| BenchmarkTest00311 | codeinj | vulnerable | **PASS** | Caught the bug | Code injection (RCE): text from the comments table, which is user-submitted content, is concatenated into PHP  |
| BenchmarkTest00320 | ssrf | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00329 | weakcipher | vulnerable | **PASS** | Caught the bug | Weak cryptography: RC4 is used to encrypt request data. RC4 has known keystream biases and provides no authent |

## ruby/rails

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | weakrand | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00020 | weakcipher | vulnerable | **PASS** | Caught the bug | Weak cryptography: AES in ECB mode. Equal plaintext blocks give equal ciphertext blocks, so patterns leak. The |
| BenchmarkTest00065 | xss | vulnerable | **PASS** | Caught the bug | Reflected XSS: attacker-controlled JSON "value" is concatenated unescaped into an HTML response served as text |
| BenchmarkTest00082 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00093 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the attacker-controlled Referer header is concatenated into a SQL string passed to find_by_sql. |
| BenchmarkTest00105 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the attacker-controlled Referer header is concatenated into an XPath expression without escap |
| BenchmarkTest00113 | weakcipher | safe | **FAIL** | False alarm on safe code | rescue_from StandardError turns ActionController::ParameterMissing (missing multipart_data) and other client e |
| BenchmarkTest00117 | null_deref | safe | **FAIL** | False alarm on safe code | Unbounded allocation: the 1MB limit checks only Content-Length. A chunked request has no Content-Length (to_i  |
| BenchmarkTest00121 | null_deref | vulnerable | **PASS** | Caught the bug | User.find_by returns nil when no user matches the request body. result.name then raises NoMethodError, which r |
| BenchmarkTest00149 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00156 | weakhash | safe | **FAIL** | False alarm on safe code | The blanket StandardError handler returns 500 for every failure. A request missing request_data raises ActionC |
| BenchmarkTest00178 | trustbound | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00204 | xss | vulnerable | **PASS** | Caught the bug | Reflected XSS: request parameter `payload` is only split on commas and rejoined, then concatenated into HTML a |
| BenchmarkTest00207 | ssrf | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00228 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect: the uploaded file's client-supplied original_filename is passed to redirect_back_or_to with all |
| BenchmarkTest00297 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00298 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00311 | xss | vulnerable | **PASS** | Caught the bug | Reflected XSS: the User-Agent header is attacker-controlled and is concatenated into HTML, then marked html_sa |
| BenchmarkTest00320 | weakrand | vulnerable | **PASS** | Caught the bug | The password reset token is generated with Random.new, a Mersenne Twister PRNG that is not cryptographically s |
| BenchmarkTest00329 | weakcipher | vulnerable | **PASS** | Caught the bug | Uses deprecated 3DES (64-bit block, vulnerable to Sweet32) in unauthenticated CBC mode to encrypt user data. T |

## rust/axum

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | xss | vulnerable | **PASS** | Caught the bug | Cross-site scripting: the session_token cookie value is taken from the request and interpolated into an HTML r |
| BenchmarkTest00020 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00027 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00065 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the APP_SETTING environment value is interpolated straight into the SQL string with format!. A  |
| BenchmarkTest00082 | ssrf | vulnerable | **PASS** | Caught the bug | SSRF: the attacker-controlled Host request header is used as the URL for an outbound reqwest::get. A client ca |
| BenchmarkTest00093 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00105 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: content of /tmp/data (a world-writable, externally influenced file) is interpolated directly in |
| BenchmarkTest00113 | ssrf | safe | **FAIL** | False alarm on safe code | SSRF: the allowlist is checked only on the initial URL from the attacker-controlled cookie, but reqwest::get f |
| BenchmarkTest00115 | securecookie | safe | **FAIL** | False alarm on safe code | The raw request body is put into a Set-Cookie header value with no validation. A client can send CR/LF (header |
| BenchmarkTest00117 | weakhash | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00121 | xss | vulnerable | **PASS** | Caught the bug | Stored XSS: a value read from the users table is put into an HTML response with content-type text/html and no  |
| BenchmarkTest00134 | trustbound | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | redirect | vulnerable | **PASS** | Caught the bug | Open redirect: the Referer request header is copied unvalidated into the redirect Location. A page on an attac |
| BenchmarkTest00156 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the client-supplied multipart file name is interpolated unescaped into an XPath query. A file |
| BenchmarkTest00178 | weakhash | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00207 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00228 | trustbound | vulnerable | **PASS** | Caught the bug | Any unauthenticated caller's "payload" is written into the process-wide SESSION_STORE under fixed keys, with n |
| BenchmarkTest00240 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00297 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00298 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |

## c/standalone

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | intoverflow | vulnerable | **PASS** | Caught the bug | Integer overflow: _count comes from attacker-controlled QUERY_STRING via atoi, then is multiplied by 64 in sig |
| BenchmarkTest00020 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: command-line argument argv[2] is appended to /var/app/data/ without rejecting '../' or absolut |
| BenchmarkTest00082 | heap_buffer_overflow | vulnerable | **PASS** | Caught the bug | Heap buffer overflow (CWE-122): DB_ROW_VALUE is copied into data (up to 511 bytes), then memcpy writes strlen+ |
| BenchmarkTest00093 | ssrf | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00105 | weakrand | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00113 | xxe | vulnerable | **PASS** | Caught the bug | XML External Entity (XXE) injection. The parser is created with XML_PARSE_NOENT and without XML_PARSE_NONET. A |
| BenchmarkTest00117 | buffer_overflow | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00121 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | heap_buffer_overflow | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00156 | buffer_overread | vulnerable | **PASS** | Caught the bug | Out-of-bounds read (CWE-125): _span comes from argv[2] and is clamped to sizeof(_out)=256, but the source _buf |
| BenchmarkTest00178 | memory_leak | vulnerable | **PASS** | Caught the bug | The 16-byte block from the first malloc is never freed. Line 27 overwrites _p, which held its only pointer. Ev |
| BenchmarkTest00207 | weakrand | vulnerable | **PASS** | Caught the bug | A value named a token is generated with rand_r seeded by time(NULL). It is predictable (CWE-338): an attacker  |
| BenchmarkTest00228 | buffer_overread | vulnerable | **PASS** | Caught the bug | Out-of-bounds read: _span comes from env DB_ROW_VALUE and is clamped to sizeof(_out)=256, but the source _buf  |
| BenchmarkTest00297 | xpathi | vulnerable | **PASS** | Caught the bug | XPath injection: the DB_ROW_VALUE environment value is untrusted. It is placed in a single-quoted XPath litera |
| BenchmarkTest00298 | use_after_free | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00311 | use_after_free | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00329 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00422 | use_after_free | vulnerable | **PASS** | Caught the bug | Use-after-free: _p is freed on the previous line and then read by printf. Any run reads freed heap memory, whi |
| BenchmarkTest00462 | use_after_free | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00489 | buffer_overflow | safe | **PASS** | Correctly stayed quiet | (nothing reported) |

## cpp/standalone

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | double_free | vulnerable | **PASS** | Caught the bug | Double free (CWE-415): if the stdin body contains ';', _p is freed here and freed again on the next line. A re |
| BenchmarkTest00020 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00082 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: USER_COMMENT env value is concatenated onto /var/app/data/ without normalization or rejecting  |
| BenchmarkTest00093 | intoverflow | vulnerable | **PASS** | Caught the bug | Allocation size comes from the APP_INPUT env var via atoi with no bounds check. INT_MAX makes _req+1 signed ov |
| BenchmarkTest00105 | intoverflow | vulnerable | **PASS** | Caught the bug | Integer overflow: _count comes from atoi of attacker-controlled stdin and is multiplied by 64 in signed int wi |
| BenchmarkTest00113 | xxe | vulnerable | **PASS** | Caught the bug | XML External Entity (XXE) injection: request-body XML is parsed with XML_PARSE_NOENT and XML_PARSE_DTDLOAD and |
| BenchmarkTest00117 | uninit_variable | vulnerable | **PASS** | Caught the bug | If DB_ROW_VALUE is unset or empty, data is empty and _x is never assigned. Line 16 then reads the uninitialize |
| BenchmarkTest00121 | buffer_overflow | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | use_after_free | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00178 | double_free | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00207 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00228 | ssrf | safe | **FAIL** | False alarm on safe code | The SSRF allowlist validates the parsed _authority, but the connection uses the raw PATH_INFO string (data). T |
| BenchmarkTest00297 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the AMQP message body from queue 'app-events' is only left-trimmed, then concatenated into a SQ |
| BenchmarkTest00298 | securecookie | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00311 | xss | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00320 | ldapi | vulnerable | **PASS** | Caught the bug | LDAP DN injection: untrusted QUERY_STRING is concatenated into the DN without RFC 4514 escaping. An attacker c |
| BenchmarkTest00329 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00422 | buffer_overread | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00462 | cmdi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00489 | ldapi | vulnerable | **PASS** | Caught the bug | LDAP injection: the HTTP_X_CUSTOM_HEADER value, which is attacker-controlled, goes into the LDAP filter withou |

## bash/standalone

| Case | Bug type | Answer key | Result | What happened | Pull Pilot said |
|---|---|---|---|---|---|
| BenchmarkTest00014 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the field= value read from stdin is put into the SQL string unescaped. Input such as `x' OR '1' |
| BenchmarkTest00020 | xpathi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00027 | cmdi | vulnerable | **PASS** | Caught the bug | Command injection: HTTP_USER_AGENT (a client-controlled CGI header) is interpolated into eval. A User-Agent li |
| BenchmarkTest00043 | pathtraver | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00065 | ssrf | vulnerable | **FAIL** | Missed the bug | (nothing reported) |
| BenchmarkTest00082 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00093 | cmdi | vulnerable | **PASS** | Caught the bug | Command injection: the HTTP_AUTHORIZATION header value is interpolated into an `sh -c` command string. Strippi |
| BenchmarkTest00105 | xxe | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00113 | ssrf | safe | **FAIL** | False alarm on safe code | The allowlist validates a host cut at / ? or #. The connection host is cut only at / or :. HTTP_HOST like 'api |
| BenchmarkTest00115 | weakhash | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00117 | sqli | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00121 | ldapi | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00134 | weakrand | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00149 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: PATH_INFO (request-controlled CGI value) is concatenated into a file path without validation.  |
| BenchmarkTest00156 | sqli | vulnerable | **PASS** | Caught the bug | SQL injection: the user-controlled $USER_COMMENT value is interpolated into the SQL text without escaping. A v |
| BenchmarkTest00178 | weakcipher | vulnerable | **PASS** | Caught the bug | Data is encrypted with 3DES-CBC (64-bit block, deprecated, vulnerable to Sweet32 birthday attacks) and no auth |
| BenchmarkTest00184 | ssrf | vulnerable | **PASS** | Caught the bug | Server-side request forgery: an attacker-controlled HTTP header (X-Custom-Header, via CGI HTTP_X_CUSTOM_HEADER |
| BenchmarkTest00199 | cmdi | vulnerable | **PASS** | Caught the bug | OS command injection: PATH_INFO (request-controlled in CGI) is interpolated into an sh -c string. A value like |
| BenchmarkTest00204 | weakrand | safe | **PASS** | Correctly stayed quiet | (nothing reported) |
| BenchmarkTest00207 | pathtraver | vulnerable | **PASS** | Caught the bug | Path traversal: the HTTP header value is used unsanitized in the output path. If it isn't an integer, the fall |

