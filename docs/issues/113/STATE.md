# State: #113 test(server): restrict the ACL test user in userWithoutGet to non-admin commands
- Path: fast
- Phase: validation
- Branch: test/113-acl-user-no-admin
- PR: #117
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 1
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (rule: one tier up, ACL category subtlety) → DONE
- engineer implement: sonnet (architect Implementer model) → stopped (usage limit, after 2 commits)
- engineer continue: opus (rule: continuations opus) → DONE
- qa round 1: opus (Sonnet unavailable, rate limit; one tier up) → PASS
- security code: opus (rule) → PASS (3 low advisories)
## Open questions
- none
## Deviations from plan
- Commit scope is `sync-server` (the package name) instead of the plan's
  `server`, matching the monorepo rule for package scopes.
- The raw probe client is closed with `destroy()` only (no `close()` first);
  it has no pending commands at that point.
- The test plan says "all five tests"; `main-redis.redis.test.ts` has four
  (same as on main). All four pass on both Redis modes.
## Verification (engineer continue)
- `main-redis.redis.test.ts`: 4/4 pass on `redis:7.2.17-alpine --requirepass`
  and on passwordless `redis:7` (7.4.12); no `sync-test-*` ACL user left
  (`ACL USERS` lists only `default` on both).
- Root `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass. No package.json or
  lockfile change.
- Root `pnpm test` (password Redis): 2306 passed, 5 failed, all timeouts in
  `multi-delivery`, `multi-cluster` and `redis-timers` Redis suites (known
  load-flaky: #110, #112, #116); the reader's ESLint boundary test also timed
  out once under the same load. None of these files is touched by this branch.
## QA verdict (round 1): PASS
- `main-redis.redis.test.ts` 4/4 on throwaway `redis:7.2.17-alpine
  --requirepass` and passwordless `redis:7` (7.4.12); only `default` left in
  `ACL USERS`. Root lint, typecheck, build pass; root `pnpm test` (Redis
  suites skipped) passes. CI: `ci.yml` is `workflow_dispatch` only, no checks.
- All 3 acceptance criteria met; no findings; all 6 commits signed.
- A first run hit a local Docker Desktop outage (timeouts); re-run after
  recovery was green. Not attributable to this PR.
