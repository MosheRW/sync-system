# State: #131 test(server): drop scripting and keyspace-scan commands from the userWithoutGet ACL user
- Path: fast
- Phase: merged (PR #137 merged 2026-12-01 as 4f476f2)
- Branch: test/131-acl-drop-scripting-scan
- PR: #137
- Plan approved by user: yes (Gate 2, with security advisory L1: add a read-only FUNCTION LIST probe; L2 out of scope, no change)
- Security-sensitive: no (architect; pm had yes, test fixture only, see architecture.md)
- Review rounds: 1 (QA round 1: PASS)
- Last updated by: pm
## Model log
- pm grooming: opus (rule: sonnet quota exhausted) → DONE
- architect plan: opus (NEXT_MODEL + sonnet quota) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (architect Implementer model) → DONE
- qa validate: opus (rule: sonnet quota) → PASS
- security code: opus (rule) → PASS
## Open questions
- none
## Deviations from plan
- Orchestrator overrode Security-sensitive (architect: no) and ran the security plan review, since the change edits an ACL rule. Result: PASS, see security.md.
- Added a fourth read-only probe, `FUNCTION LIST` expecting `/^NOPERM/` (user decision at Gate 2, security advisory L1).
- Worktree `node_modules` was stale (`yaml` declared in apps/sync-server/package.json but not installed), so root typecheck/lint/test failed before any change of ours; fixed locally with `pnpm install --frozen-lockfile` (no lockfile or package.json change).
## Verification (engineer, 2026-12-01)
- `docker run -d --rm --name t131-pw -p 127.0.0.1:6531:6379 redis:7 redis-server --requirepass t131pw --save "" --appendonly no --maxmemory-policy noeviction` (Redis 7.4.12)
- `docker run -d --rm --name t131-nopw -p 127.0.0.1:6532:6379 redis:7 redis-server --save "" --appendonly no --maxmemory-policy noeviction`
- TDD check: with the probes added but the rule unchanged, `SYNC_TEST_REDIS_URL=redis://:t131pw@127.0.0.1:6531 pnpm exec vitest run test/main-redis.redis.test.ts` failed (`SCAN 0` resolved `['0', []]` instead of rejecting): 1 failed, 3 passed.
- After the rule change, in apps/sync-server:
  - `SYNC_TEST_REDIS_URL=redis://:t131pw@127.0.0.1:6531 pnpm exec vitest run test/main-redis.redis.test.ts`: 4/4 passed
  - `SYNC_TEST_REDIS_URL=redis://127.0.0.1:6532 pnpm exec vitest run test/main-redis.redis.test.ts`: 4/4 passed
- `docker rm -f t131-pw t131-nopw` (only these two removed; no t131- containers left, no test processes left)
- Root: `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm test` exit 0 (protocol 215, sync-server 2162 passed / 283 skipped, client 581, react 227, reader 1101), `pnpm build` exit 0.
## Verification (qa, round 1, 2026-12-01)
- Verdict: PASS (4/4 ACs met). Review comment posted on PR #137.
- Containers `t131-qa-pw` (127.0.0.1:6533, `--requirepass`) and `t131-qa-nopw` (127.0.0.1:6534), Redis 7.4.12: `main-redis.redis.test.ts` 4/4 on each; no leftover ACL users; both containers removed.
- Root `pnpm lint`, `pnpm typecheck`, `pnpm build`: exit 0. Root `pnpm test`: the first run hit an unrelated timeout in `tokens-check.int.test.ts` ("refuses the 601st check", 5000 ms, under machine load). It passed alone, and a sync-server rerun passed 2162/2162 (283 skipped); client 581, react 227, reader 1101 and release scripts 138 all passed.
- CI: no checks on PR branches (ADR 0018). All 5 commits signed.
