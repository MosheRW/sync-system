# State: #99 fix(server): share the per-app wrong-door budget and tokens.check limit across instances
- Path: fast
- Phase: merged (PR #120 merged 2026-11-30 as 0b946ef)
- Branch: fix/99-shared-door-limits
- PR: #120
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: pm
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: Claude Opus 5.5 → DONE (no new ADR; Redis-error behaviour settled by ADR 0014 + 0025)
- security plan: Claude Opus 5.5 (rule: security always opus) → PASS (0 critical, 0 high, 0 medium, 6 low D1-D6; controls DB1-DB10 in security.md)
- engineer implement: opus (rule: security-sensitive, Implementer model: opus) → BLOCKED (one existing doc-pin test needed an update)
- engineer fix: opus (rule: fix round) → DONE (pin updated with user approval; PR marked ready)
- qa review: opus (NEXT_MODEL) → PASS
- security code: opus (rule: security always opus) → PASS (0 critical/high/medium; low D2, D3, D4 accepted; DB1-DB10 verified)
## Gate 2 (2026-11-30)
- Plan approved by the user.
- tokens.check: the user confirmed it stays per instance and is documented (no `lt:<ns>` store).
- Redis-error behaviour: fail closed per ADR 0014 / ADR 0025 (no new ADR).
## Open questions
- none
## Check runs (2026-11-30, engineer)
- Redis: local Docker `redis-issue-99`, redis:7.2.17-alpine (`redis-server
  --version`: v=7.2.17), 127.0.0.1:56399, CI-only password as in ci.yml.
  CI is paused (#54), so nothing runs on the PR branch.
- `pnpm lint`: pass. `pnpm typecheck`: pass. `pnpm build`: pass.
- Non-Redis, `cd apps/sync-server && npx vitest run`: 2091 passed, 1 failed
  (repo-hygiene doc pin above), 283 skipped (Redis suites).
- Redis suites, `SYNC_TEST_REDIS_URL=redis://:ci-only-redis-password@127.0.0.1:56399
  npx vitest run --maxWorkers=2 redis.test`: 276 passed, 6 failed. The
  failures were 5 in `multi-cluster.redis.test.ts` and 1 in
  `redis-stored-values.redis.test.ts`, all `1001` or 5 s timeouts under host
  load (other sessions' Redis containers and suites were running). Re-run
  alone, `npx vitest run test/multi-cluster.redis.test.ts
  test/redis-stored-values.redis.test.ts`: 90 passed, 0 failed.
- `test/door-budget.redis.test.ts` alone (unit, two-instance, fail-closed):
  17 passed. It passed in the full Redis-URL run at `--maxWorkers=4` (run 4:
  2370 passed, 2 failed = repo-hygiene + a `multi-parking` storage-start
  flake).
- Door paths on the Redis store, `SYNC_TEST_STORE=redis ... npx vitest run
  test/join-bruteforce.int.test.ts test/join-code.int.test.ts
  test/join-privacy.int.test.ts test/door-guard.test.ts
  test/door-compare.test.ts test/door-budget`: 94 passed, 0 failed.
- Full `SYNC_TEST_STORE=redis` runs: run 3 had 2370 passed, 2 failed
  (repo-hygiene, and an `empty-end` 5 s timeout). Run 5 had 43 failed in 23
  files during peak host load (845 s; "Redis is unreachable", `1001`,
  timeouts, including #41's `join-budget.redis` suite). Treat both as load,
  not as a result.
- Load flake in the new suite, fixed by 7a96516: in loaded full runs, the
  two-instance test hit the 2 s default `next()` wait, and the fail-closed
  setup hit its 1 s connect timeout. 7a96516 gives these steps 10 s and 5 s
  (only the new file; the stall still uses the 300 ms command timeout).
- The two-instance test fails with the `server.ts` wiring removed (ZCARD 0,
  not 60), so it proves DB8/D1.
- After 41a13de (the pin update): `npx vitest run test/repo-hygiene.test.ts`
  48 passed; non-Redis `npx vitest run` 2092 passed, 0 failed, 283 skipped.
## Deviations from plan
- Issue cites "ADR 0024" for fail-closed; the correct references are ADR 0014 and ADR 0025.
- `test/keys.test.ts` was not modified (no edits to existing tests). The
  `appDoorBudget` key and `KeyPartError` assertions are in the new
  `test/door-budget.test.ts`.
- `parseRefundReply` (security D5) is exported from
  `src/storage/redis/door-budget.ts` and unit-tested.
- The conventions row links ADR 0025 only (it names ADR 0014 in the text), so
  the table keeps its column widths and the diff stays one line.
- Extra commit 7a96516: longer waits in the new Redis test file (load flake).
- Existing-test edit, approved by the user after the engineer's BLOCKED
  result: 41a13de replaces the one string pinned in
  `test/repo-hygiene.test.ts` (from #41, "The per-app wrong-door budget and
  `tokens.check` stay per instance") with the new operator-guide statements.
  No other existing test was edited.
## QA (round 1, 2026-11-30): PASS
- Review comment on PR #120. Head ccf8f92. No CI on PR branches; all checks run locally.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass.
- Memory `npx vitest run`: 2092 passed, 0 failed, 283 skipped.
- `door-budget.redis` + `door-budget` with Redis URL: 41 passed.
- All `redis.test` files (`--maxWorkers=2`): 279 passed, 3 failed in
  `multi-approvals`, `multi-cluster`, `multi-delivery` (not touched by the
  PR); rerun alone 29 passed: load flakes.
- `SYNC_TEST_STORE=redis` door paths + `redis-privacy` + `join-budget*`:
  115 passed.
- Acceptance criteria 6/6 met. All 14 commits signed. Local merge preview
  with main: clean, operator-guide pins hold.
