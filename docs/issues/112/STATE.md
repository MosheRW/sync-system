# State: #112 test: make multi-cluster redis tests stable under load
- Path: fast
- Phase: implementation
- Branch: test/112-multi-cluster-stall-tolerance
- PR: #121
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (default; NEXT_MODEL) → DONE (resumed twice after usage-limit stops)
- engineer implement: sonnet (architect Implementer model; NEXT_MODEL) → ESCALATE (see below)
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

## Open questions
- Escalated: the two new AC18 last-slot load failures (2 s default `next()` on the join replies; 200 ms sleep before the `replaced` check) are outside the approved plan (the plan keeps the sleep). Fixing them widens waits beyond the Gate 2 decision. Needs an Opus/architect decision.
- Gate 2: are the two 8 s `next()` waits (AC16, AC18 last-slot) and the AC18 last-slot 120 s test timeout acceptable as "no assertion loosened"? (recommended: yes)
- Follow-up: C14, AC18 create-if-absent and AC18 take-back still flake under load (not in this spec).
## Deviations from plan
- none
