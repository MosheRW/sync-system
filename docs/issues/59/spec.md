# Spec: #59 test(server): close remaining gaps in the operator-guide secret check (follow-up to #51)

Issue: https://github.com/MosheRW/sync-system/issues/59
Path: fast. Type: test.
Source: security review advisory A4, https://github.com/MosheRW/sync-system/pull/57#issuecomment-7106374194

## Problem
The "operator guide passes secrets safely (#51)" check in
`apps/sync-server/test/repo-hygiene.test.ts` scans the guide's code blocks for
literal values of `TOKEN_SECRET`, `TOKEN_SECRET_PREVIOUS` and `REDIS_URL`
(command-line `-e`/`--env` forms and `literalSecrets` assignment forms), with a
self-check that proves the guards catch known-bad samples. Two gaps remain
(the guide uses neither today):

- The safe-value check only looks at how the value starts, so
  `${TOKEN_SECRET}abc`, `${TOKEN_SECRET:?}abc` and
  `REDIS_URL: ${SCHEME}://:pw@redis` count as safe.
- Some assignment forms are not recognised: `env NAME=...`, Dockerfile `ENV`
  and `ARG`, `--build-arg NAME=...`, `cmd && NAME=...`, the first item of
  `[NAME=...]`, `declare -x` / `readonly`.

## Acceptance criteria
- [ ] The safe-value pattern is anchored to the whole value; each suffix form above (`${TOKEN_SECRET}abc`, `${TOKEN_SECRET:?}abc`, `REDIS_URL: ${SCHEME}://:pw@redis`) fails the test.
- [ ] Each assignment form above (`env`, `ENV`, `ARG`, `--build-arg`, `&&`, first item of `[...]`, `declare -x`, `readonly`), with a literal value, fails the test.
- [ ] Each new form is in the test's self-check, and the current operator guide still passes (including the #58 wording: `--env-file`, `docker inspect`, `600`, `TOKEN_SECRET_FILE`, `/run/secrets/`).
- [ ] No regex with nested or overlapping quantifiers (no ReDoS).

## Scope
- `apps/sync-server/test/repo-hygiene.test.ts`, only the "operator guide passes secrets safely (#51)" check.
- Variables covered: `TOKEN_SECRET`, `TOKEN_SECRET_PREVIOUS`, `REDIS_URL`.
- Context: #58 (PR #76) rewrote the guide's "Passing secrets to the container" section to use `TOKEN_SECRET_FILE` and `/run/secrets/<name>`. The existing #51 assertions must keep passing against it.

## Out of scope
- Operator guide content (#60 owns the Swarm guidance there).
- The `ci.yml` checks in the same test file (#56 runs in parallel and edits that file; keep this change scoped to the #51 check to avoid conflicts).
- `docs/roadmap.md`.

## Open questions
- None.
