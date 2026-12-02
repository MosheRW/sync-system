# Architecture: #151 timer may fire up to 30 s late after a timed-out claim

- Path: **full** (was fast). The plan changes behaviour (timer latency after
  a lost Redis reply) and the stored timer hash layout (a new field), and
  needs an ADR. Spec and plan go to the user together (combined Gate 1/2).
- Branch: `fix/151-timer-late-fire`, stacked on `test/152-default-timing-load-flakes`
  (PR #160, #152), part of stack #161; merge bottom-up.
- Spec: [spec.md](spec.md). ADR: [0030](../../decisions/0030-release-timed-out-timer-claims.md) (Proposed),
  amends [0013](../../decisions/0013-persistent-group-timers.md).

## Repo layout
Monorepo (pnpm workspaces, no submodules). Touched package:
`apps/sync-server` only (`pnpm --filter @mosherw/sync-system-server lint|typecheck|test|build`,
plus root `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`). Docs in
`docs/`, a changeset in `.changeset/`. No other repo.

## Decisions
- **ADR 0030 (Proposed): release a timer claim whose reply was lost**, with an
  ownership token. Options, recommendation and trade-off are in the ADR;
  summary for Gate 2:

  | Option | Late fire after a lost claim reply | Cost / risk |
  |---|---|---|
  | (b) keep and document | up to 30 s lease + 1 s poll | none in code; up to 64 timers per lost poll wait 30 s |
  | shorter lease | up to the new lease | slow handlers get fired twice; window only shrinks |
  | release by score only | link back + 1 poll | a same-millisecond claim of another instance is released too: double firing |
  | **release with token (recommended)** | **link back + 1 poll** (measured ~30 ms after a stall ends) | one field write per claimed timer, one small Lua script |

  Recommendation: **option (a), released with a token**. Trade-off: a little
  more Lua and a new hash field, in exchange for closing a 30 s window
  without touching the lease or the exactly-once rule.

## Evidence (2026-12-02)
Scratch test (uncommitted, deleted; kept outside the repo at
`<scratchpad>/a151/zz151-repro.redis.test.ts`): a real `RedisLink` to
`redis-load-150` (`SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390`), one
`RedisTimerBackend` on a `ManualScheduler`, a `grace` timer due at +10 ms,
`runDue()` stepped by 1 s of manual time until it fires. Quiet gate before
every run (CPU 6-12 %), marker file, foreign-process watcher: no overlap, no
run discarded.

| Scenario | Command timeout | Runs | Claim script ran? (score after) | Link back after | Fired at (deadline +10) |
|---|---|---|---|---|---|
| B: instance event loop stalls right after the claim is written (900 / 2500 / 3500 ms) | 500 / 2000 / 2000 ms | 3 x 3 | **yes** (lease end, +30 010) | stall + 25-37 ms | **+30 010 ms** every time (1 fire) |
| B + simulated release after reconnect (Lua `ZADD XX <stored at>`) | same | 2 x 3 | yes, then released (1 member) | same | **+10** at the next poll, 1 fire, due set empty |
| A: Redis busy (Lua loop 1500 / 3500 ms), claim queued behind it | 500 / 2000 ms | 2 x 2 | no (+10): the dropped connection's queued command did not run here (Docker Desktop) | ~5 970 ms | +1 010 (next poll after reconnect) |
| C: connection stalled at the proxy (command never reaches Redis) | 500 ms | 7 | no (+10) | ~535 ms | +1 010 |

Reading:
- The late fire is real and deterministic once the script runs and its reply
  misses the timeout: `command()` rejects, `replace()` destroys the
  connection, the reply is never delivered, `pollLoop` logs
  `timer_poll_failed` and returns; nobody sees the timer until the lease end.
  This matches #110 Revision 1's 3.5 s injection.
- The likeliest production trigger is the **instance's own** stall (GC pause,
  CPU saturation) longer than 2 s, not Redis: then Redis is healthy and the
  link is back within tens of ms, so the 30 s is almost all avoidable delay.
- Whether a busy Redis still runs a dropped connection's queued command is
  platform dependent (it did not here); the design must not rely on either.
- Releasing after the reconnect fires the timer at the next poll, once.

## Answers to the spec's open questions
1. **Acceptable bound per kind:** one bound for all kinds, set by the
   strictest (grace handoff): "within about one poll after this instance's
   Redis link answers again", never worse than today (30 s lease + 1 s). No
   per-kind mechanism: the other kinds (max session, frozen end, keep-alive,
   door pause) only gain from it.
2. **Shorter lease:** no. The lease must outlast the slowest legitimate run
   (group lock wait 5 s, commit up to the 2 s command timeout, renewals up to
   the 30 s hold cap, `GROUP_LEASE_MAX_HOLD_MS`); shortening it risks firing
   a slow handler twice and still leaves a window. `TIMER_LEASE_MS` stays
   30 s.
3. **Release or re-check:** release. Re-checking cannot help (a leased timer
   is invisible until its score changes). Releasing is safe because the
   timed-out reply is never delivered (connection destroyed), so this
   claimer fired none of those timers; the token restricts the release to
   exactly this claim's leases, so another instance's in-flight timer is
   never released.
4. **(a) or (b):** **(a)**, as ADR 0030 option 5. (b) remains the fallback
   if the user prefers no code change: then only ADR 0013 (amendment note)
   and the operator guide's outage section change (chunk 1 and 5 only).

## Approach
1. **Token on claim.** `claimDue()` creates a token per call
   (`randomBytes(6).toString('base64url')`, uniqueness only, not a secret)
   and passes it as `ARGV[6]` to `CLAIM_DUE`. In the branch where the timer
   data exists, the script also does
   `HSET <tp><ns:gid> 'claim:'..kind token` (the key exists, so its TTL is
   kept; no key is created).
2. **Remember an unanswered claim.** Only when the `link.script(CLAIM_DUE, ...)`
   call itself throws (any error: the reply, and so the claim, is unknown),
   `claimDue()` records `{token, leaseEnd}` in a private list `unanswered`
   (cap 16, oldest dropped; each lives at most one lease) and rethrows, so
   `timer_poll_failed` is logged as today. Errors **after** a reply was
   received never record anything (those timers may have been fired).
3. **Release before claiming.** At the top of each `pollLoop` iteration
   (after the `connected` check), for each entry with `leaseEnd > now`, run
   the new `RELEASE_CLAIM` script; drop the entry when it answers, or when
   `leaseEnd <= now` (the lease already ended: ADR 0013 path). If it throws,
   keep the entry, log `timer_poll_failed` as today and return (retried at
   the next poll; the release is idempotent). The reconnect already runs a
   poll (`redis-storage.ts` `onRecovered` -> `timers.runDue()`), and the 1 s
   safety poll covers the rest. Log `timer_claim_released` (debug, count
   only) when it moved something.
4. **`RELEASE_CLAIM` (Lua, `scripts.ts`).** KEYS: `due`; ARGV: timer hash
   prefix, `leaseEnd`, `token`. For each member of
   `ZRANGEBYSCORE due leaseEnd leaseEnd`: split `ns:gid` / `kind` as
   `CLAIM_DUE` does; skip unless `HGET hash 'claim:'..kind == token`; read
   the timer value, `pcall(cjson.decode)`, and if `at` is a number,
   `ZADD due XX at member` and `HDEL hash 'claim:'..kind`. Invalid data is
   left alone (its lease ends and `CLAIM_DUE`'s C1 path drops it). Returns
   the count moved.
5. **Token cleanup.** `consume` in the `COMMIT` script deletes
   `'claim:'..w.f` with the timer field (one `HDEL` with two fields), and
   `clear()` adds a second `plan.hdel(..., 'claim:'+kind)`. `clearGroup()` and
   `ended.ts` already `DEL` the whole hash. A re-arm leaves a stale token,
   harmless: the score no longer matches.
6. **Fold-in (neighbouring, few lines).** In `claimDue()`, the `ZREM` of an
   invalid timer (`store_document_invalid`) is awaited inside the fire loop:
   if it fails, the rest of the already claimed batch is never fired and
   waits 30 s, the same symptom. Wrap it in `try/catch` (log
   `timer_drop_failed` warn, continue the loop), so the remaining timers
   fire; the invalid member's lease ends and it is dropped again later.

Rejected: shorter lease, re-check, release by score only, a separate
`claim:<token>` key listing members (it would hold group IDs up to 30 s
after a group ends, against AC24's "deleted when the group ends"), and a
fractional per-claim score (exact-float equality across JS/Lua/Redis,
collisions still possible). Details in ADR 0030.

## Exactly-once argument (for review)
- The lost reply is never delivered (`connect.ts` `command()`/`replace()`), so
  no `fire()` ran for that claim. Non-timeout failures (connection `end`)
  reject pending commands the same way.
- The release touches a member only if its score is still this claim's
  `leaseEnd` and its token is this claim's: not consumed, not cleared, not
  re-armed (re-arm changes the score; a re-arm to exactly `leaseEnd` is
  restored to its own `at`, no change), and not claimed by anyone else (the
  score was in the future until the release).
- Restoring the stored `at` puts the member back as if the claim never ran;
  the next `CLAIM_DUE` (any instance) claims it atomically, once.
- A late release after the lease ended is skipped (`leaseEnd <= now`); even
  if it raced, the score would already differ from `leaseEnd` after a new
  claim (new lease end) or a consume (member gone).

## Files to create / modify
- `apps/sync-server/src/storage/redis/scripts.ts`: `CLAIM_DUE` takes `ARGV[6]`
  token and writes `claim:<kind>`; new `RELEASE_CLAIM`; `COMMIT` `consume`
  branch also deletes `claim:<kind>`; doc comments.
- `apps/sync-server/src/storage/redis/timers.ts`: token per claim,
  `unanswered` list, release step in `pollLoop`, `clear()` second `hdel`,
  per-item `try/catch` around the invalid-timer `ZREM`; class doc comment
  (ADR 0030).
- `apps/sync-server/src/limits/constants.ts`: no value change; the
  `TIMER_LEASE_MS` doc comment mentions that a lost claim reply is released
  sooner (ADR 0030).
- `apps/sync-server/test/redis-timers.redis.test.ts`: new tests (test plan).
- `apps/sync-server/test/helpers/`: if useful, a small `lostReply(link, script)`
  wrapper (runs the script, then throws `StorageUnavailableError`), in the
  test file or a helper.
- `docs/decisions/0030-release-timed-out-timer-claims.md`: Proposed -> Accepted.
- `docs/decisions/0013-persistent-group-timers.md`: one status line
  `- Amended by: [0030](0030-release-timed-out-timer-claims.md)` (decision text unchanged).
- `docs/conventions.md`: "Group timers" row: add "; a claim whose reply was
  lost is released when the link is back (0030)" and the ADR link.
- `docs/operator-guide.md`: outage section, one bullet on the timer bound.
- `.changeset/release-lost-timer-claims.md`: server `patch`.

## Data model changes
Redis only, no migration: the group timer hash `<prefix>:v1:t:<ns>:<gid>` may
hold an extra field `claim:<kind>` (random token, no user data) while a timer
is leased. Expand-only and backward compatible: older instances never read
it; their consume leaves a stale token, which is harmless and deleted with
the hash. `CLAIM_DUE` and `COMMIT` change text, so their SHAs change; each
version loads its own (EVALSHA with EVAL fallback). Rollback: revert; leftover
`claim:*` fields expire with their group. Key TTLs unchanged (AC24).

## Contracts
No protocol, API or message change. Internal Lua contracts:
- `CLAIM_DUE` KEYS `[due, live]`, ARGV `[tp, now, lease, limit, lgp, token]`
  (new 6th arg; reply unchanged).
- `RELEASE_CLAIM` KEYS `[due]`, ARGV `[tp, leaseEnd, token]` -> integer
  (members moved back).
- `COMMIT` op `consume`: also `HDEL h 'claim:'..f`.

## Docker impact: none

## Docs impact
`docs/operator-guide.md` (outage section: "a timer whose claim reply was lost
fires about one poll after this instance's Redis link answers again; if the
instance never reconnects, another one fires it after the 30 s lease"),
`docs/conventions.md` (Group timers row), ADR 0013 (amended-by line), ADR
0030 (accepted), `.changeset/*.md` (patch). README/protocol: none.

## Risks / edge cases
- **Lost release reply:** the release is idempotent (token + score check), so
  retrying is safe; a release that ran but timed out leaves the timer due,
  and it is claimed normally.
- **Instance whose link never comes back / restart / crash:** the `unanswered`
  list is in memory, so the ADR 0013 lease applies (30 s), as today.
- **Several orphaned claims in a row** (repeated stalls): bounded list (16),
  each released or expired by its lease.
- **Batch of 64:** all members of the lost claim are released at once; the
  following `CLAIM_DUE` takes up to 64 again (`again` loop unchanged).
- **Mixed versions:** an old instance's claims have no token and are never
  released by a new one (lease as today); an old instance never releases.
- **Script error after partial writes:** a Lua runtime error in `CLAIM_DUE`
  after some `ZADD XX` is also "unknown reply": recorded and released, safe
  for the same reasons.
- **`timer_claim_invalid` reply** (script text mismatch): not released (would
  loop every second); lease as today.
- **Clock:** `leaseEnd` and `now` are this instance's clock, as in ADR 0013;
  nothing new.

## Security-sensitive areas
Security-sensitive: yes
- **Exactly-once timer firing across instances** (AC19): a wrong release
  could fire a handler twice (two handoffs, two prompts, a group ended
  twice) or skip one. `timers.ts`, `scripts.ts` (`CLAIM_DUE`, `RELEASE_CLAIM`,
  `COMMIT` consume).
- **Redis schema / queries on group data:** a new field in the group timer
  hash and a new Lua script parsing stored timer JSON (`cjson`, must not
  error on hostile or invalid data: security C1 handling stays).
- **Data lifetime (AC24):** the new field must never outlive the group or
  hold user data (token only; deleted with the hash).
- No auth, endpoint, input, secret, crypto (the token is not a secret) or
  dependency change.

## Implementer model
Implementer model: opus
Reason: security-sensitive Lua changes to the claim and commit scripts with an exactly-once invariant, a new stored field, and an ADR; not a pattern copy.

## Test plan (mapped to acceptance criteria)
All Redis runs follow the **quiet-machine rule** of #150/#152: before each
run, CPU average below 35 % over about 30 s (`Get-Counter` as in
[#152](../152/architecture.md)) and no other session's vitest/pnpm
test/lint/typecheck (by command line and parent chain); run vitest by
absolute path (`<worktree>/apps/sync-server/node_modules/vitest/vitest.mjs`);
marker `<notes-dir>/redis-load-RUNNING` while running; a watcher samples
foreign processes every 10 s, an overlapped run is discarded and rerun;
Redis `redis-load-150`, `SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390` exactly.

New tests in `test/redis-timers.redis.test.ts` (ManualScheduler; "lost
reply" = a link wrapper that runs `CLAIM_DUE` for real, then throws
`StorageUnavailableError`, like a dropped connection):
1. **AC2 bound + once:** a `grace` timer due at +10; the first claim's reply
   is lost (`timer_poll_failed`, nothing fired, score = lease end, token field
   set); the next `runDue()` **without advancing time** fires it exactly once;
   `due` set empty and no `claim:*` field left after the consume.
2. **AC2 across instances, no double firing:** two backends on one prefix and
   one `ManualScheduler` (so both claims get the **same lease end**): A's
   claim of timer X loses its reply; B claims timer Y in the same
   millisecond and holds its handler; A's poll releases X only; Y is not
   fired again and keeps B's lease (score and token unchanged); X fires once
   in total, Y once.
3. **Re-armed while unanswered:** after the lost claim, a group task re-arms
   the same kind to +60 s; the release leaves score +60 s (no early fire);
   it fires once at +60 s.
4. **Cleared while unanswered:** after the lost claim, `clear()` (and in a
   second case `clearGroup()`); the release moves nothing; never fires;
   timer hash without `claim:*`.
5. **Release fails, then retried:** the `RELEASE_CLAIM` call also fails once;
   the next poll releases and fires once. And: if the link stays failing
   until past the lease end, the entry is dropped and the timer fires once
   after the lease (ADR 0013 path).
6. **Errors after a reply release nothing:** with a claim of two timers
   where the invalid one's `ZREM` fails (fold-in), the valid one still fires
   in the same poll, and a later poll does not fire it again.
7. **Real stall regression (C4 path):** real link, command timeout 500 ms,
   a 900 ms synchronous stall injected right after `CLAIM_DUE` is written
   (as in Evidence B); after the link is back, one `runDue()` fires the
   timer at deadline +10 (manual), exactly once. Asserts
   `redis_unreachable`, `timer_poll_failed` were logged.
8. **Invalid stored data on release:** hash value `{"at":"NaN"}` with a
   matching token: `RELEASE_CLAIM` moves nothing and does not error.

Existing guarantees, **unchanged and passing** (AC3):
`test/contracts/timers.ts` via `redis-timers` (fires each kind once, replace
and clear, re-armed timer kept), "fires deadlines that passed while nothing
ran, once (AC12)", "runs a timer again after its lease when the handler
failed" (still 30 s: a handler failure is not a lost reply), C1, F13, AC24
TTL, #47 batches (the `CLAIM_DUE` call counts stay 3 and 2);
`multi-timers.redis.test.ts` (every kind once with three instances, AC19);
`restart-timers.redis.test.ts` (AC12); `redis-privacy.redis.test.ts` (AC24:
no key or value with the group ID after the end); `keys.test.ts`.

Commands (from `apps/sync-server`, `V=<worktree>/apps/sync-server/node_modules/vitest/vitest.mjs`):
- `pnpm lint`, `pnpm typecheck`, `pnpm build` at the root (AC6).
- **Quiet bar, N = 5:**
  `node $V run --no-file-parallelism test/redis-timers.redis.test.ts test/multi-timers.redis.test.ts test/restart-timers.redis.test.ts test/redis-privacy.redis.test.ts test/failed-commit.redis.test.ts test/keys.test.ts test/group-timers.test.ts`
  Bar: every test passes 5/5.
- **Full suite once, quiet:** `pnpm test` at the root with
  `SYNC_TEST_REDIS_URL` set. Bar: all pass (reader too).
- **Count bar under load, N = 3** (#152 step 3 shape, the spec's load: full
  `apps/sync-server` and full `apps/reader` `vitest run` in parallel). Bar:
  every test of the files above passes 3/3; any failure elsewhere is
  recorded and classified with #152's class 1 (a close or start-up error
  with `storage_unavailable_closed`, `timer_poll_failed`,
  `pubsub_link_lost:stalled` or `instance_fenced`). A **double firing or a
  timer firing early** in any run is a FAIL, never a class.
- Record CPU-before per run, discarded runs, and the results in STATE.md.

## Implementation chunks
1. `docs(adr): accept 0030 release-timed-out-timer-claims` (ADR 0030 status
   Accepted with the user's choice; ADR 0013 "Amended by" line;
   `docs/conventions.md` Group timers row). If the user picks (b), this
   chunk instead records 0030 as Accepted with option 1 and only chunk 5
   follows.
2. `fix(storage): tag each timer claim with an ownership token`
   (`CLAIM_DUE` 6th arg + `claim:<kind>` field; `COMMIT` consume and `clear()`
   delete it; tests 4 (clear part) and AC24 still green).
3. `fix(storage): release a timer claim whose reply was lost`
   (`RELEASE_CLAIM`, `unanswered` list, release step in `pollLoop`; tests 1-3,
   5, 8).
4. `fix(storage): fire the rest of a claimed batch when a drop fails`
   (fold-in; test 6).
5. `test(storage): cover a lost timer claim reply under a real stall` (test 7).
6. `docs(server): state the timer late-fire bound after a lost redis reply`
   (operator guide outage bullet, `TIMER_LEASE_MS` comment if not done in
   chunk 3, `.changeset/release-lost-timer-claims.md` server patch:
   "A timer whose Redis claim reply was lost (a stall longer than
   `REDIS_COMMAND_TIMEOUT_MS`) now fires about one poll after the link is
   back, instead of up to 30 s late.").
7. `docs(state): record verification for #151` (bars and numbers in
   STATE.md).
