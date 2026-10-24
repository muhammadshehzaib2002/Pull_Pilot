import { LANGUAGE_PACKS } from './language-packs';

/** Original Pull Pilot review guidance. Examples are data, never executed. */
export interface ReviewRule {
  id: string;
  guidance: string;
  rationale: string;
  trigger: string;
  buggy: string;
  fixed: string;
  nonTrigger: string;
}
export interface RulePack {
  id: string;
  version: string;
  patterns: string[];
  rules: ReviewRule[];
}
function rule(id: string, guidance: string, trigger: string, buggy: string, fixed: string, nonTrigger: string): ReviewRule {
  return { id, guidance, rationale: guidance, trigger, buggy, fixed, nonTrigger };
}
function pack(id: string, patterns: string[], rules: ReviewRule[], version = '1.0.0'): RulePack {
  return { id, version, patterns, rules };
}

// Ordered special-file precedence: select the first matching pack only.
export const RULE_PACKS: RulePack[] = [
  pack('github-actions', ['.github/workflows/*.{yml,yaml}'], [
    rule('actions-untrusted-shell', 'Trace event-controlled values into run scripts. Report interpolation only when attacker-controlled data can become shell syntax.',
      'A pull-request title is interpolated directly into a shell script.',
      'run: echo "${{ github.event.pull_request.title }}"',
      'env: { TITLE: "${{ github.event.pull_request.title }}" }\nrun: printf "%s\\n" "$TITLE"',
      'run: echo "${{ github.sha }}"'),
    rule('actions-token-boundary', 'Check changed token permissions and untrusted checkout execution together. Establish an actual privileged capability or required permission before claiming exposure or failure.',
      'A pull_request_target job checks out and executes an external contributor head with a write token.',
      'on: pull_request_target\npermissions: write-all\nsteps: checkout PR head; run PR script',
      'on: pull_request\npermissions: contents: read\nsteps: checkout PR head; run isolated tests',
      'on: push\npermissions: contents: write\nsteps: publish approved release'),
  ]),
  pack('manifests', ['**/package.json', '**/Cargo.toml', '**/pom.xml', '**/go.mod', '**/pyproject.toml', '**/composer.json'], [
    rule('manifest-runtime-contract', 'Compare changed engines, build targets, exports and runtime dependencies with supplied callers and deployment configuration. Report a demonstrated incompatibility; advisory versions remain the dependency scanner responsibility.',
      'The Node entry point uses an API unavailable in the newly supported runtime.',
      'package.json: engines.node >=14; entry: fetch(url)',
      'package.json: engines.node >=18; entry: fetch(url)',
      'engines.node >=18; entry supplies its own fetch implementation'),
    rule('manifest-production-dependency', 'Check whether runtime imports are moved into development-only dependencies when the shown deployment omits development dependencies.',
      'Production omits dev dependencies but the entry point imports one.',
      'devDependencies: express; deploy: npm ci --omit=dev; entry: require("express")',
      'dependencies: express; deploy: npm ci --omit=dev; entry: require("express")',
      'devDependencies: eslint; eslint is used only during development'),
  ]),
  pack('dockerfile', ['**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile'], [
    rule('docker-stage-artifact', 'Trace COPY --from paths, build output and runtime entry points across stages. Report missing artifacts only when shown build behavior establishes the mismatch.',
      'The build writes dist but the runtime copies build.',
      'RUN tsc --outDir dist\nCOPY --from=builder /app/build ./dist',
      'RUN tsc --outDir dist\nCOPY --from=builder /app/dist ./dist',
      'COPY --from=builder /app/build ./dist; shown builder emits build'),
    rule('docker-secret-layer', 'Check whether changed build instructions persist supplied credentials in image layers or final runtime files. Do not treat ordinary build arguments as secrets without evidence.',
      'An authenticated registry config is copied into the final image.',
      'COPY .npmrc /root/.npmrc # supplied file contains registry token',
      'RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci',
      'ARG APP_VERSION=1.0; label includes a public version'),
  ]),
  pack('terraform', ['**/*.{tf,tfvars,tofu}'], [
    rule('terraform-exposure', 'Trace changed ingress, IAM and public-access settings to the affected service and trust boundary. Distinguish a required public endpoint from an exposed private service.',
      'A private database security group now permits all IPv4 clients.',
      'private database ingress: port 5432; cidr_blocks = ["0.0.0.0/0"]',
      'private database ingress: port 5432; cidr_blocks = [var.app_subnet]',
      'public HTTPS load balancer ingress: port 443; cidr_blocks = ["0.0.0.0/0"]'),
    rule('terraform-state-lifecycle', 'Review resource identity, replacement and lifecycle changes against supplied stateful-service requirements. Do not assume data loss without a documented replacement or deletion trigger.',
      'A database replacement destroys the only persisted copy under the supplied retention contract.',
      'replace database; skip_final_snapshot = true; retention requires recoverable copy',
      'replace database; final_snapshot_identifier = var.snapshot; restore verified',
      'replace disposable development database with no retention contract'),
  ]),
  pack('javascript-typescript', ['**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'], [
    rule('js-async-order', 'Trace await, Promise.all, cancellation and shared mutations in execution order. Establish supported overlapping inputs; result-array order does not serialize callbacks.',
      'A shared counter is sampled after asynchronous work settles out of order.',
      'await Promise.all(items.map(async x => { await work(x); return index++; }))',
      'await Promise.all(items.map(async (x, index) => { await work(x); return index; }))',
      'for (const x of items) { await work(x); results.push(index++); }'),
    rule('js-trust-boundary', 'Trace shown request data into SQL, shell, HTML and authorization decisions. Account for parameter binding, escaping and validated ownership before flagging an unsafe sink.',
      'A shown HTTP query value is interpolated into SQL.',
      'db.query(`SELECT * FROM users WHERE id = ${req.query.id}`)',
      'db.query("SELECT * FROM users WHERE id = ?", [req.query.id])',
      'db.query("SELECT COUNT(*) FROM users")'),
  ]),
  pack('python', ['**/*.{py,pyi}'], [
    rule('python-resource-scope', 'Trace file, transaction and async resource cleanup on shown success and exception paths; account for context managers and ownership transfer.',
      'A function owns an open file and an exception bypasses close.',
      'f = open(path)\nparse(f)\nf.close()',
      'with open(path) as f:\n    parse(f)',
      'return open(path) # contract transfers ownership to caller'),
    rule('python-shared-default', 'Check mutation of mutable defaults or shared class state only when supported repeated calls can leak state between operations.',
      'Two calls without an argument share the mutated default list.',
      'def add(x, values=[]):\n    values.append(x)\n    return values',
      'def add(x, values=None):\n    values = [] if values is None else values\n    values.append(x)\n    return values',
      'def contains(x, values=()):\n    return x in values'),
  ]),
  pack('java', ['**/*.java'], [
    rule('java-null-contract', 'Establish nullable values from supplied declarations, producers or API contracts before reporting dereferences. Check short-circuit guards and Optional behavior.',
      'A documented nullable lookup is dereferenced without a guard.',
      '@Nullable User find(); String name() { return find().getName(); }',
      '@Nullable User find(); String name() { User u = find(); return u == null ? "" : u.getName(); }',
      '@NonNull User find(); String name() { return find().getName(); }'),
    rule('java-resource-concurrency', 'Trace owned AutoCloseable resources and mutable state shared across threads. Account for try-with-resources, finally, synchronization and concurrent collection guarantees.',
      'A JDBC connection is owned locally but an exception bypasses close.',
      'Connection c = source.getConnection(); query(c); c.close();',
      'try (Connection c = source.getConnection()) { query(c); }',
      'void query(Connection c) { /* caller owns and closes c */ }'),
  ]),
  pack('go', ['**/*.go'], [
    rule('go-error-resource', 'Trace returned errors and ownership before use or deferred cleanup. Check actual method semantics: nil receivers do not automatically panic; os.File.Read and Close return ErrInvalid on nil. An ignored os.Open error can still violate a required original-error contract. Establish a real consequence before assigning severity.',
      'A missing path must return its original os.Open PathError, but the reader replaces it with ErrInvalid.',
      'f, _ := os.Open(path); defer f.Close(); return io.ReadAll(f)',
      'f, err := os.Open(path); if err != nil { return nil, err }; defer f.Close(); return io.ReadAll(f)',
      'f is a non-nil reader passed by a caller that retains ownership'),
    rule('go-cancellation', 'Check goroutine and channel lifetime against the supplied context and shutdown contract. Establish a blocked path or shared access before claiming a leak or race.',
      'A producer blocks on send after its only consumer cancels.',
      'for value := range source { out <- value } // consumer may cancel',
      'for value := range source { select { case out <- value: case <-ctx.Done(): return } }',
      'out is buffered for the proven finite source and always drained'),
  ], '1.0.1'),
  pack('rust', ['**/*.rs'], [
    rule('rust-unsafe-boundary', 'Review unsafe pointer validity, lifetime, alignment and aliasing against the actual safety contract. Safe Rust ownership alone is not evidence of a memory-safety defect.',
      'A returned raw pointer refers to a vector dropped at function return.',
      'fn ptr() -> *const u8 { let data = vec![1u8]; data.as_ptr() }',
      'fn data() -> Vec<u8> { vec![1u8] }',
      'a raw pointer is consumed only while its backing vector remains alive'),
    rule('rust-failure-lock', 'Trace Result handling, panic behavior and locks held across await against supported error paths and executor requirements. Do not recommend unwrap removal without a reachable failure.',
      'A supported missing key is unwrapped on a request path.',
      'let value = map.get(&request.key).unwrap(); // missing keys supported',
      'let value = map.get(&request.key).ok_or(Error::NotFound)?;',
      'a constant known-present key is established immediately before lookup'),
  ]),
  ...LANGUAGE_PACKS,
  pack('yaml-json', ['**/*.{yaml,yml,json,json5}'], [
    rule('config-consumer-contract', 'Compare changed keys, types, units and defaults with the supplied consumer/schema. Unknown consumers or personal formatting preferences do not establish a defect.',
      'The supplied consumer requires a numeric timeout but config supplies text.',
      'timeout_ms: "five seconds"; schema: timeout_ms is integer milliseconds',
      'timeout_ms: 5000; schema: timeout_ms is integer milliseconds',
      'timeout: "5s"; supplied schema explicitly accepts duration strings'),
    rule('config-duplicate-key', 'Check duplicate keys only when the shown parser overwrites a required value or rejects the document. Respect the actual parser semantics.',
      'A JSON parser keeps the later duplicate key and disables required auth.',
      '{"auth":true,"auth":false} // consumer uses last key; auth required',
      '{"auth":true}',
      '{"primary":{"auth":true},"secondary":{"auth":false}}'),
  ]),
];
