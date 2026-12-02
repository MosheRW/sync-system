# Spec: #131 test(server): drop scripting and keyspace-scan commands from the userWithoutGet ACL user

Issue: https://github.com/MosheRW/sync-system/issues/131
Path: fast. Type: test.

## Problem

Low advisory 1 from the security code review of PR #117 (follow-up to #113).

`userWithoutGet` in `apps/sync-server/test/main-redis.redis.test.ts` uses
`+@all -@dangerous +info -get`. Some server-wide commands outside
`@dangerous` are still allowed:

- `SCRIPT FLUSH`, `FUNCTION FLUSH` / `FUNCTION DELETE` / `FUNCTION LOAD`:
  could clear the script cache or functions on the shared test Redis.
- `SCAN` and `RANDOMKEY`: reveal key names outside the test prefix (not
  values).

Impact is low: the server falls back from EVALSHA to EVAL on NOSCRIPT and
uses no Redis functions, and the user's password exists only in the test
process. Suggested fix: add `-@scripting -scan -randomkey` to the rule.

## Acceptance criteria

- [ ] AC1: The `userWithoutGet` helper's ACL rule also denies `@scripting`,
  `SCAN` and `RANDOMKEY` (e.g. by appending `-@scripting -scan -randomkey`).
- [ ] AC2: The three tests that use the helper (wrong-password AC4,
  storage-start failure, exit-1 child) still pass on both password-protected
  and passwordless Redis 7.
- [ ] AC3: The existing read-only NOPERM probe is extended with a read-only
  check (e.g. `SCAN 0` and/or `SCRIPT EXISTS <sha>` rejected with NOPERM).
  No destructive probes (no `SCRIPT FLUSH`, `FUNCTION FLUSH`, etc.).
- [ ] AC4: Lint, typecheck, test and build pass. No new dependencies.

## Out of scope

- Changing the ACL rules of any non-test user or of the production Redis
  configuration.
- Restricting `INFO` or other commands beyond those listed above.

## Refs

- #113
- #117
