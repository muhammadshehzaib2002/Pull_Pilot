# Bind saved AI keys to their owners

## Confirmed gaps

The shared AES-256-GCM decryptor does not explicitly pin a 16-byte authentication
tag. Vault ciphertext authenticates the key text but not its user or provider.
Someone with database write access can move a complete valid encrypted envelope
to another user's row. These are defense-in-depth changes for that threat model.

## Implementation plan

1. Pin `authTagLength: 16` when creating both cipher and decipher. Strictly
   validate hexadecimal fields and existing IV/salt/tag sizes before deriving a
   key, rejecting truncated tags and hex strings that Node would silently trim.
2. Add optional additional authenticated data (AAD) to the shared primitive.
   Keep existing non-vault encrypted artifacts compatible. Introduce dedicated
   vault methods with required owner/provider context, domain-separated and
   unambiguously encoded. Mark new vault envelopes with an authenticated v2
   context; normal vault reads must never fall back to unbound decryption.
3. Use the authenticated request's user ID when saving and generating test
   drafts, and the authorized review user's ID in both worker loading paths.
   Never derive the expected owner from the possibly substituted vault row.
4. Provide a separate, operator-run legacy rewrap command. Default to dry run,
   process bounded batches sequentially, verify existing v2 rows, use conditional
   updates to avoid overwriting concurrent changes, and output only counts.
5. Test shortened tags, malformed encodings, envelope swapping, changed provider,
   missing/wrong AAD, downgrade attempts, migration reruns/conflicts/failures, and
   each API/worker caller. Run the full backend suite and TypeScript build, then
   review, commit, push, and verify GitHub's commit.

## Rollout

No schema migration or master-key rotation is required. Keep `ENCRYPTION_KEY`
unchanged. Back up the database, stop old API/worker instances and key writers,
and run the **new build's** migration with the deployment's normal environment:

```sh
npm run build --workspace backend
npm run vault:migrate --workspace backend
npm run vault:migrate --workspace backend -- --apply
npm run vault:migrate --workspace backend
```

The first/last commands without `--apply` are dry runs. Require zero failures and
conflicts; the final dry run must report zero legacy rows. Then start all new API
and worker instances together. Do not run old code against upgraded records.
For container deployments, run the same compiled script from the new backend
image with the usual database/master-key environment before starting services.
Users may instead re-save keys through the new API. Unmigrated keys fail closed.

The migration trusts the owner/provider currently assigned to legacy rows; old
ciphertexts cannot prove their historical owner. Resolve suspected database
tampering before migration. Owner binding prevents cross-owner ciphertext reuse,
not arbitrary damage to the rest of a compromised database or replay of an old
valid key for the same owner/provider. No production data is changed as part of
the code/test/push task.

## API reference

The implementation follows Node's documented `authTagLength` restriction and
`setAAD()` before `update()` APIs:
https://nodejs.org/docs/latest-v22.x/api/crypto.html

## Validation results

- All 122 backend test files / 2,210 tests passed; 9 external integration suites /
  84 tests were skipped because their external services are not configured locally.
- The backend TypeScript production build passed.
- Coverage includes full and truncated tags, strict hex parsing, all four AI
  providers, owner/provider substitutions, missing AAD and version downgrades.
- Controller/HTTP tests verify authenticated ownership on saves and draft reads.
  Worker tests use a real swapped encrypted key to prove AI is never invoked and
  cover authorized-owner binding again in the optional test-gap retry path.
- Migration tests use real cryptography with a mocked database: dry runs, bounded
  pages, reruns, concurrent saves/deletions, invalid rows and wrong master keys.
  No migration was run against a live database.
