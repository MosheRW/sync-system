# State: #112 test: make multi-cluster redis tests stable under load
- Path: fast
- Phase: merged (PR #121 merged 2026-12-01 as 42fb47a)
- Branch: test/112-multi-cluster-stall-tolerance
- PR: #121
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 1
- Last updated by: pm
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (default; NEXT_MODEL) → DONE (resumed twice after usage-limit stops)
- engineer implement: sonnet (architect Implementer model) → ESCALATE (AC18 last-slot load waits outside plan)
- engineer continue: opus (escalation; rule) → BLOCKED (10-run bar not met under ambient load; see below)
- engineer continue: opus (rule: continuation) → DONE (user option (a): verification re-run on a quiet machine; all bars met)
- qa review: sonnet (default; NEXT_MODEL) → PASS
- security code: opus (rule) → PASS (0 findings)
## Implementation status
All 4 chunks committed and pushed (9ca4754, d16dcd6, 2b768a0, 8a8cf28). Diff is limited to
`apps/sync-server/test/multi-cluster.redis.test.ts`; no scratch file committed.

Stall re-checks (uncommitted scratch copies, deleted; busy-wait 1200 ms, AC24 700 ms; old = HEAD~4, new = HEAD;
`SYNC_TEST_REDIS_URL=redis://127.0.0.1:56391 npx vitest run test/zz112<old|new>-<case>.redis.test.ts -t <name>`):
- AC6 (after start): old FAIL (`Redis connection failed` / unreachable), new pass
- AC16 (after the 40 creates): old FAIL (1001), new pass
- AC18 last-slot (700-1200 ms after groupAcross, round 6): old FAIL (1001), new pass
- AC19 (before advance; after cut): old FAIL (1001), new pass (one new run hit an unrelated 2 s `next` timeout at group.created in the first group; re-run 2/2 pass)
- C11 (busy 1200 and sleep 1100): old FAIL (503), new pass
- AC24 (700 ms before join.approve): old pass in this run (the architect saw a fail), new pass

10 consecutive runs of the file (no injection, machine under heavy background load from other sessions,
`vitest import` 4-18 s): 5/10 fully green (runs 1, 5, 6, 9, 10); runs 2, 3, 4, 7, 8 had failures.
Failures in the named tests: AC24 run 2 (1001 waiting for join.decided, the documented 1 s self-fence residual),
AC19 run 3 (`storage start failed`, a start-up cascade after the take-back test timed out), AC18 last-slot
run 4 (`timed out waiting for a message`: the 2 s `next()` on the join replies) and run 8 (`expected [] to have
a length of 1`: the 200 ms `sleep` before the `replaced` check). Others: create-if-absent (runs 2, 3, 4, 8), take-back, AC18 fence, AC22, AC25 (out of scope, #110).

## Continue run (opus, 2026-11-30)
Chunk 5 pushed (2f5f177): AC18 last-slot joiners' `next()` gets 8 s; the `sleep(200)` before the `replaced`
check becomes `waitUntil(() => resumers.some(isReplaced), 8_000)`; `expect(replaced).toHaveLength(1)` unchanged.
File lint (prettier, eslint) and `tsc --noEmit` pass.

10 consecutive runs (`SYNC_TEST_REDIS_URL=redis://127.0.0.1:56391 npx vitest run test/multi-cluster.redis.test.ts`,
no injection, no `|| break`, 12 tests run each time, none skipped; machine under heavy load from other sessions,
`vitest import` 4.7-26 s): **3/10 fully green** (runs 5, 6, 7). The two clean runs with import ~5 s passed fully;
every failing run had import 10-26 s.
Named-test failures:
- AC18 last-slot, 5 runs: run 1 L202 `socket closed (1001)` on the join replies; run 2 L202 1001; run 3 L211
  1001 waiting for `group.resumed`; run 8 L214 `timed out waiting for the replaced leader` (8 s, neither resumer
  got `group.ended/replaced`); run 9 L199 `groupAcross` timed out on `group.created`.
- AC24, run 2: L534 1001 waiting for `group.ended` (documented 1 s self-fence residual).
- AC6, run 9: `storage start failed` in `startCluster` (L122).
- AC16, AC19, C11: passed in 10/10.
Others (out of scope, #110): take-back (1, 2, 4, 8), create-if-absent (1, 2, 3, 4, 8, 9), AC18 fence (2, 8),
AC22 (9), AC25 (1, 2), C14 (1, 2, 4, 8, 9, 10). These also show `Redis connection failed` and 1001 closes.

The new chunk removed the two failure modes it targeted (2 s `next()` timeout, empty `replaced` after 200 ms).
The remaining AC18 last-slot failures are 1001 closes (an instance self-fenced, so a >3 s stall at
`selfFenceMs: 3_000`) and start-up failures. Test waits can't fix those. Fixing them needs longer
`STALL_TOLERANT` windows or helper changes (`cluster.ts` is off-limits), so the plan has to change.
Not run, because the no-load bar already fails and the ambient load would make the results meaningless:
the 5 parallel-load iterations, full `pnpm lint/typecheck/test/build`. PR #121 stays draft.

## Verification re-run (opus, 2026-11-30, user option (a))
No code changes. Started when another session's `pnpm -r test` finished (CPU was ~100% at 22:58, waited
until 4 samples < 35%). CPU = Win32_Processor LoadPercentage, sampled before each run and every 5 s during it.

1. 10 consecutive runs, from `apps/sync-server`:
   `SYNC_TEST_REDIS_URL=redis://127.0.0.1:56391 npx vitest run test/multi-cluster.redis.test.ts`
   (23:01-23:05). **10/10 fully green**, `12 passed (12)` every run, none skipped.
   CPU before 1-37 %, peak during 18-56 % (runs 6 and 7 peaked at 55/56 %, both green);
   vitest import 1.59-1.95 s.
2. 5 parallel-load iterations (23:05-23:12): each runs `npx vitest run` (full package) plus 2 copies of
   `npx vitest run test/multi-cluster.redis.test.ts` at once. CPU before 6-21 %, 100 % during (the H load itself).
   Import: copies 3.3-5.2 s, full run 241-254 s (summed across workers).
   **AC6, AC16, AC18 last-slot, AC19, AC24, C11 passed in 15/15 executions.** The multi-cluster file ran
   12 tests in every execution. No AC24 self-fence residual occurred.
   Non-named failures (not blocking): AC22 in all 3 executions of iteration 1 (`Redis connection failed
   (REDIS_URL)` in `startCluster`, #110 scope); main-redis AC4 in all 5 full runs (see 3).
   Copies in iterations 2-5: 12/12 each.
3. `pnpm lint` pass, `pnpm typecheck` pass, `pnpm build` pass. `pnpm test` with
   `SYNC_TEST_REDIS_URL=redis://127.0.0.1:56391`: 1 failure, main-redis AC4 (`Redis connection failed` instead
   of `Redis authentication failed`). It fails the same way alone on a quiet machine: the local container has no
   `requirepass`, while CI runs Redis with `--requirepass` (`.github/workflows/ci.yml`). Not related to this
   branch (diff touches only `multi-cluster.redis.test.ts`). Re-run against a temporary password-protected
   `redis:7-alpine` on port 56392 (removed afterwards): `pnpm test` **pass** (sync-server 2315 passed,
   3 skipped, as before; all other packages green).

## Open questions
- Resolved by the re-run above: the BLOCKED 10-run bar (option (a) chosen), the AC18 last-slot run 8 question
  (did not recur), and the Gate 2 8 s waits question (accepted with 2f5f177).
- (resolved) BLOCKED: the 10-run bar fails under the current ambient machine load (3/10). Options: (a) re-run the
  verification when the machine is quiet (runs with import ~5 s were green); (b) architect widens
  `STALL_TOLERANT` (e.g. `selfFenceMs`/`livenessMs`) for AC18 last-slot, a Gate 2 change; (c) accept AC18
  last-slot 1001/start-up residuals like AC24's and track them in #110.
- AC18 last-slot run 8 (no `replaced` within 8 s after both `group.resumed`): likely the replaced
  session's instance self-fenced (1001 instead of `replaced`), but not proven; worth an architect look.
- Escalated: the two new AC18 last-slot load failures (2 s default `next()` on the join replies; 200 ms sleep before the `replaced` check) are outside the approved plan (the plan keeps the sleep). Fixing them widens waits beyond the Gate 2 decision. Needs an Opus/architect decision.
- Gate 2: are the two 8 s `next()` waits (AC16, AC18 last-slot) and the AC18 last-slot 120 s test timeout acceptable as "no assertion loosened"? (recommended: yes)
- Follow-up: C14, AC18 create-if-absent and AC18 take-back still flake under load (not in this spec).
## Deviations from plan
- User decision (extends Gate 2, 2026-11-30): AC18 last-slot joiners' `next()` waits 8 s and the fixed
  `sleep(200)` before the `replaced` check becomes a condition wait (8 s); the `expect` is unchanged. Commit 2f5f177.
