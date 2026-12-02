# State: #151 fix(sync-server): timer may fire up to 30 s late after a timed-out claim
- Path: full (switched from fast by the architect: behaviour and stored timer hash change, ADR 0030; combined Gate 1/2)
- Phase: implementation
- Branch: fix/151-timer-late-fire
- PR: #162 (draft, base test/152-default-timing-load-flakes; linked into stack #161)
- Plan approved by user: yes (2026-12-02, Gate 1/2): ADR 0030 = option 5
- Security-sensitive: yes (exactly-once timer firing across instances, new Lua script and hash field on group data)
- Review rounds: 0
- Last updated by: engineer
- Stacked on #152 / PR #160 (branch test/152-default-timing-load-flakes); merge bottom-up
- Part of stack #161
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (default) → DONE
- security plan r1: opus (rule) → PASS
- engineer implement: opus (architect Implementer model; security-sensitive) → in progress
## Architect evidence (2026-12-02)
- Scratch reproduction (uncommitted, deleted from the repo; copy at `<scratchpad>/a151/zz151-repro.redis.test.ts`), real link to `redis-load-150`, quiet gate before every run (CPU 6-12 %), marker and foreign-process watcher: no overlap, no run discarded.
- Event-loop stall right after the claim is written (900/2500/3500 ms vs 500/2000/2000 ms command timeout), 3 runs x 3: claim ran (score = lease end), reply dropped, link back 25-37 ms after the stall, timer fired at deadline + 30 000 ms, once, every time.
- Same with a simulated release after reconnect, 2 runs x 3: fired at the next poll (deadline +0), once, due set empty.
- Redis busy (Lua loop) 2 runs x 2 and proxy stall 7 runs: the claim did not run (no lease left), fired at the next poll after reconnect.
## Security plan review r1 (2026-12-02)
- PASS: 0 critical, 0 high, 2 medium (S1 release error policy, S2 invalid stored `at` in RELEASE_CLAIM), 4 low (L1-L4). Required controls RC1-RC11 in [security.md](security.md) join the plan.
## Open questions
- none (Gate 1/2 2026-12-02: spec approved as written, plan approved, ADR 0030 = option 5)
## Deviations from plan
- none
