# State: #116 test: stabilize redis-timers backlog tests under concurrent load
- Path: fast
- Phase: implementation
- Branch: test/116-redis-timers-backlog-timeout
- PR: #118
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- engineer implement: sonnet (architect Implementer model; resumed after rate limit) → BLOCKED (verification incomplete: Redis container died during round 4)
## Open questions
- Redis (Docker) died during the load rounds. Needs the container back on 6391, then rerun round 4 (2 parallel full suites) and `pnpm test`, then `gh pr ready 118` and board move to In Review.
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
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass. `pnpm test`: NOT run (Redis down).
