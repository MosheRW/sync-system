# State: #127 test(sync-server): heartbeat 'keeps a client that answers pings' flaky under load
- Path: fast
- Phase: merged (PR #147 merged 2026-12-01 as ab8cee7)
- Branch: test/127-heartbeat-pong-flake
- PR: #147
- Plan approved by user: yes (Gate 2, 2026-12-01, no ADRs)
- Security-sensitive: no
- Review rounds: 1
- Last updated by: pm
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02) → DONE
- architect plan: opus (rule: Sonnet quota exhausted; pm NEXT_MODEL sonnet) → DONE
- engineer implement: opus (rule: Sonnet quota exhausted; architect Implementer model sonnet) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted; engineer NEXT_MODEL sonnet) → PASS
- security code r1: opus (rule: always opus) → PASS (0 findings; audit cross-spawn known, #142)
## Implementation results (2026-12-01)
- Chunk 1 done: `heartbeat.test.ts` "keeps a client that answers pings" uses a 1 000 ms heartbeat, waits for 3 client-seen pings (`waitUntil` 10 s), 4 assertions, 30 s test timeout; `sleep` import removed.
- Stall evidence (scratch copy, deleted, never committed): old test (40 ms) + 300 ms busy-wait in the first `ping` listener: client terminated (`heartbeat_terminated`); with the original `sleep(250)` check the assertion passed only because the overdue sleep timer resolved before the termination, with the check 100 ms later it failed. New test (1 000 ms), D = 300: passed. New test, D = 1 200: failed (documented bound).
- Quiet repeat: 10/10 runs of `heartbeat.test.ts`, 11/11 tests each. CPU 6%.
- Load: 5 iterations (full sync-server `vitest run` + 2 heartbeat copies, in parallel). Target test 15/15 passed (about 3.1 s each). Full runs 129 files passed / 25 skipped, 2194 tests passed / 283 skipped (Redis suites, no `SYNC_TEST_REDIS_URL`); no failures elsewhere. CPU before each iteration: 7%, 20%, 6%, 19%, 17%; no other vitest process.
- Root checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass. `pnpm audit` fails on cross-spawn (GHSA-ghv9-86vm-4v8m), tracked in #142, out of scope.
## QA verdict (round 1, 2026-12-01): PASS
- AC1 met, AC2 met. Root lint, typecheck, build and test all pass. `pnpm audit` fails on cross-spawn (#142), out of scope.
- Quiet: 10/10 runs of `heartbeat.test.ts`. Load: 5 iterations (full sync-server run + 2 copies); target test 15/15 passed; CPU before each: 16, 15, 28, 22, 9%.
- Non-blocking: the PR body verification checkboxes are unticked.
## Open questions
- Resolved in architecture.md: AC2 = 10 quiet runs + 5 load iterations (target test 15/15), as in #112.
## Deviations from plan
- none
