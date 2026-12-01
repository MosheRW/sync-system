# State: #116 test: stabilize redis-timers backlog tests under concurrent load
- Path: fast
- Phase: merged (PR #118 merged 2026-11-30 as 5613a62)
- Branch: test/116-redis-timers-backlog-timeout
- PR: #118
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 1
- Last updated by: pm
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- engineer implement: sonnet (architect Implementer model; resumed after rate limit) → BLOCKED (verification incomplete: Redis container died during round 4)
- engineer continue: opus (rule: continuation) → DONE
- qa review: sonnet (NEXT_MODEL) → PASS
## Open questions
- none
## Deviations from plan
- none

## Verification (#116)
Baseline on the unchanged file: 2 of 2 parallel full suites failed redis-timers (129 test timeout 5000 ms; 64 test got 1 CLAIM_DUE call instead of 3).
After the fix (commits 1-3):
- Solo `redis-timers.redis.test.ts`: 3 of 3 pass 11/11 (file 13.46 s, 12.80 s, 9.58 s).
- 5 rounds x 2 parallel full `npx vitest run`: redis-timers never failed in any run (it appears in no failure list). Per round (a / b), failures in other files are out of scope (#110/#103):
  - R1: a multi-cluster, multi-timers; b multi-delivery, multi-timers
  - R2: a multi-cluster, restart-timers; b multi-cluster
  - R3: a multi-cluster, multi-delivery, restart-timers; b ran only 142 of 149 files (7 vitest worker timeout errors), 0 test failures
  - R4: INVALID. Redis went down mid-round (14 and 9 failed files, 4429 s); not counted.
  - R5: a and b 149/149 files pass.
  So 8 clean runs plus R3-b (7 files not run, so redis-timers pass not confirmed). R4 must be rerun.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass (no code changed after them).

Continuation (2026-11-30, Redis back on 6391). Runs used the JSON reporter, so each
result below is read per file from the report, not inferred from a missing failure:
- R4 rerun, 2 parallel full suites (149/149 files ran in each):
  - a: redis-timers 11/11 pass (file 3.14 s, slowest test 768 ms). 13 other files failed.
  - b: redis-timers 11/11 pass (file 5.93 s, slowest test 1658 ms). 14 other files failed.
  The Redis server stayed up the whole time (no restart, 0 rejected connections).
  The other files mostly failed with host-side connection errors (`StorageStartError`,
  `Redis connection failed`, socket closed 1001), which points at the Docker port
  proxy under load. Out of scope: instance, lease-lock, multi-approvals,
  multi-cluster, multi-delivery, multi-liveness, multi-parking, multi-process,
  multi-sweep, multi-timers, outage, redis-privacy, redis-stored-values,
  redis-storage-contracts, ended-invalid-codes, restart-timers, restart.
- R3-b rerun, 2 parallel full suites (149/149 files ran in each):
  - a: redis-timers 11/11 pass (2.08 s, slowest 276 ms). Others failed: instance,
    multi-cluster, multi-delivery, multi-timers, outage, redis-stored-values.
  - b: redis-timers 11/11 pass (2.25 s, slowest 354 ms). Others failed: heartbeat,
    lease-lock, multi-cluster, multi-delivery, outage, redis-privacy, redis-stored-values.
- Earlier logs (R1 to R5): the default reporter lists only failing files, so they
  don't name redis-timers. In every one except R3-b and R4, all 149 files ran and
  redis-timers isn't in any failure list, so it passed there. That's an inference,
  not a per-file record.
- `pnpm test` (root): protocol 215/215. sync-server 144/149 files; redis-timers
  passed (not in the failure list); 12 tests failed in multi-cluster,
  multi-delivery, multi-sweep, multi-timers and outage (out of scope, #110/#103).
  pnpm stopped at the first failing package, so the rest were run on their own:
  client 581/581, react 227/227, reader 1101/1101, release scripts 130/130.
- Result: redis-timers passed 11/11 in all 4 load runs of this continuation and
  in all 7 complete earlier runs (R1, R2, R5 a+b and R3-a). It never failed after the fix.
