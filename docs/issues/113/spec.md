# Spec: test(server): restrict the ACL test user in userWithoutGet to non-admin commands

Issue: https://github.com/MosheRW/sync-system/issues/113 (Refs: #102, #105)
Path: fast

## Problem
`userWithoutGet` in `apps/sync-server/test/main-redis.redis.test.ts` creates a
throwaway ACL user with `+@all -get`. Keys are limited to the test prefix, but
keyless admin commands (`ACL`, `CONFIG`, `FLUSHALL`, ...) stay allowed. If a run
crashes before `ACL DELUSER`, an admin-capable user with an unknown random
password remains on the test Redis. Impact is limited to the throwaway test
Redis (Low advisory from the security review of PR #105).

## Acceptance criteria
- [ ] The helper's ACL rules also drop dangerous/admin commands (e.g.
      `-@dangerous`).
- [ ] The three tests using the helper (wrong-password AC4, storage-start
      failure, exit-1 child) still pass against password-protected and
      passwordless Redis 7.
- [ ] Lint, typecheck, test and build pass; no new dependencies.

## Out of scope
- Any file other than the helper and its direct callers in
  `main-redis.redis.test.ts` (multi-cluster and redis-timers tests are being
  edited in parallel elsewhere).
- Changing production code or Redis setup in CI.
