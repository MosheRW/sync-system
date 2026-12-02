# State: #151 fix(sync-server): timer may fire up to 30 s late after a timed-out claim
- Path: full (switched from fast by the architect: behaviour and stored timer hash change, ADR 0030; combined Gate 1/2)
- Phase: ready-to-merge (QA r1 PASS, security r1 PASS; part of stack #161, Gate 3 with the whole stack)
- Branch: fix/151-timer-late-fire
- PR: #162 (draft, base test/152-default-timing-load-flakes; linked into stack #161)
- Plan approved by user: yes (2026-12-02, Gate 1/2): ADR 0030 = option 5
- Security-sensitive: yes (exactly-once timer firing across instances, new Lua script and hash field on group data)
- Review rounds: 1
- Last updated by: orchestrator
- Stacked on #152 / PR #160 (branch test/152-default-timing-load-flakes); merge bottom-up
- Part of stack #161
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (default) → DONE
- security plan r1: opus (rule) → PASS
- engineer implement: opus (architect Implementer model; security-sensitive) → DONE
- qa review r1: opus (NEXT_MODEL) → PASS
- security code r1: opus (rule) → PASS (0 critical/high/medium; A1 low: redis.pcall for HGETs in RELEASE_CLAIM; A2 info: parseTimer accepts at < 0; base-branch ws/minimatch advisories noted)
## Architect evidence (2026-12-02)
- Scratch reproduction (uncommitted, deleted from the repo; copy at `<scratchpad>/a151/zz151-repro.redis.test.ts`), real link to `redis-load-150`, quiet gate before every run (CPU 6-12 %), marker and foreign-process watcher: no overlap, no run discarded.
- Event-loop stall right after the claim is written (900/2500/3500 ms vs 500/2000/2000 ms command timeout), 3 runs x 3: claim ran (score = lease end), reply dropped, link back 25-37 ms after the stall, timer fired at deadline + 30 000 ms, once, every time.
- Same with a simulated release after reconnect, 2 runs x 3: fired at the next poll (deadline +0), once, due set empty.
- Redis busy (Lua loop) 2 runs x 2 and proxy stall 7 runs: the claim did not run (no lease left), fired at the next poll after reconnect.
## Security plan review r1 (2026-12-02)
- PASS: 0 critical, 0 high, 2 medium (S1 release error policy, S2 invalid stored `at` in RELEASE_CLAIM), 4 low (L1-L4). Required controls RC1-RC11 in [security.md](security.md) join the plan.
## Verification (engineer, 2026-12-02)
Redis `redis-load-150` (`SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390`). Quiet gate
before every run (CPU average < 35 % over 30 s, no other session's
vitest/pnpm test/lint/typecheck), marker `<notes-dir>/redis-load-RUNNING`
while running, foreign-process watcher every 10 s. Script kept outside the
repo (`<scratchpad>/a151/verify.sh`). No run overlapped; none discarded.
- **Quiet bar, N = 5** (`vitest run --no-file-parallelism` of the 7 plan
  files, 193 tests): 5/5 all pass. CPU before: 14, 9, 9, 11, 9 %.
- **Real-stall test alone, N = 5** (test 7): 5/5 pass. CPU before: 11, 9, 9, 11, 15 %.
- **Full suite** (`pnpm test` at the root, CPU before 8 %): all pass
  (protocol 215, sync-server 2561 + 4 skipped, client 581, react 227,
  reader 1101, release scripts).
- **Count bar under load, N = 3** (full `apps/sync-server` and full
  `apps/reader` `vitest run` in parallel; CPU before 10, 7, 10 %): the 7
  plan files 193/193 in 3/3. Reader 1101/1101 in 3/3. Elsewhere, 1 failure
  in each of runs 1 and 2, none in run 3:
  - run 1: `multi-cluster` "limits: connections per instance; door
    failures add up across instances (AC22)": `socket closed (1001
    temporarily unavailable) while waiting for codes.updated`.
  - run 2: `multi-cluster` "a commit whose lease lapsed aborts; the other
    instance's write stands (AC18 fence)": `socket closed (1001 temporarily
    unavailable) while waiting for group.joined`.
  - Both are #152 class 1 (a 1001 close: storage unavailable under load).
    No timer was involved, and AC22 is "record only" in #152. Server logs
    were not dumped (#152's diag script not applied), so the log marker
    itself was not seen.
  - **No double firing and no early firing** in any run.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass.
## QA review r1 (2026-12-02): PASS
- Review comment on PR #162. Quiet gate before every Redis run, marker and
  foreign-process watcher; no overlap, nothing discarded.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass.
- Quiet bar N = 5 (7 plan files): 193/193 in 5/5 (CPU before 9 % each).
- Full `pnpm test`: all pass (CPU before 8 %).
- Load bar N = 3 (full sync-server + full reader in parallel): 3/3 fully
  green, server 2561 (+4 skipped), reader 1101 (CPU before 14, 10, 9 %).
- No double or early firing. AC 1-4 and 6 met, AC5 n/a (option a);
  RC1-RC11 implemented and tested. CI is `workflow_dispatch` only (no checks).
- Commits carry no co-author trailers (system instruction; not a finding).
## Open questions
- Gate 3 (2026-12-02, stack #161): Q1 = C, security A1 (redis.pcall for the HGETs in RELEASE_CLAIM) accepted as is; Q2 = A, ws GHSA-37g9-w4hg-h9qr to a follow-up issue; Q3 = A, minimatch / sync-throwing handler / parseTimer at < 0 grouped into one follow-up issue.
- none (Gate 1/2 2026-12-02: spec approved as written, plan approved, ADR 0030 = option 5)
## Deviations from plan
- Fault injection for tests 1-6 and RC11 lives in a new helper
  `apps/sync-server/test/helpers/faulty-link.ts` (the plan allowed a helper).
- Security low advisories adopted: L1 (`arm()` deletes `claim:<kind>`), L2
  (`RELEASE_CLAIM` looks at `LIMIT 0 256` members, 4 x the batch), L3
  (`CLAIM_DUE` writes the token before the lease). L4: no change (info).
- New warn event `timer_release_failed` (S1/RC5: a release reply error,
  entry dropped); `timer_drop_failed` for the fold-in.
- Test 8 / RC11(a): a stored `{"at":-5}` is refused by `RELEASE_CLAIM`
  (needs 0 <= at <= 2^53) but read by the server after the lease, as
  before #151, so it fires once after the lease; the other invalid values
  are dropped (C1) and never fire.
