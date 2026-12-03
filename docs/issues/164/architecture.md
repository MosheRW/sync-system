# Architecture: #164 chore: small pre-existing findings from #150/#152/#151 reviews

Path: fast. Branch `chore/164-review-findings`, stacked on `build/163-ws`
(#163); merge bottom-up.

## Scope

- **AC1 (a), minimatch >= 11.0.7: folded into #163** (orchestrator
  decision). #163's lockfile refresh resolves it; this branch does not
  touch `pnpm-lock.yaml` or any `package.json`. AC1 is verified here only
  (`pnpm why minimatch` on this branch after #163 is in its base shows
  no version below 11.0.7).
- **AC2 (b)**: a timer handler that throws synchronously no longer stops
  the rest of its claimed batch.
- **AC3 (c)**: `parseTimer` rejects a stored timer with `at < 0`.
- Out of scope: the 30 s lease, the claim design, the memory backend.

## Repo layout

Monorepo (pnpm workspaces, `pnpm-workspace.yaml`), no submodules. Only
`apps/sync-server` (`@mosherw/sync-system-server`) changes, plus one
changeset. Checks: root `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm build`, and the Redis suite (test plan).

## Decisions

Decisions: none open. Both changes follow ADR 0013 (a timer whose handler
failed runs again after the lease) and ADR 0030 (release only claims whose
reply was lost). No new ADR.

## Current behaviour (on main)

`RedisTimerBackend.claimDue()` (`apps/sync-server/src/storage/redis/timers.ts`)
calls `this.fire?.(...)` for each claimed timer in a plain `for` loop. A
synchronous throw leaves the loop, `claimDue()` rejects, `pollLoop()` logs
`timer_poll_failed` and returns. Every timer after the throwing one in that
batch is already leased (score = lease end) but never fired, so it fires
only after the 30 s lease. The #151 test "records nothing when a handler
throws after the claim reply (#151 RC1)" records exactly that
(`grace@30010`).

`parseTimer` checks `at` with `Number.isSafeInteger` only, so `{"at":-5}`
passes, fires once after the lease (the #151 S2 test records this as a
special case), while `RELEASE_CLAIM` refuses it (`at >= 0`).

### The memory backend

`MemoryTimerBackend` (`apps/sync-server/src/groups/group-timers.ts`) runs
each timer in its own `scheduler.at` callback and forgets it **before**
calling `fire`. So in memory one timer's failure can never hold back
another one (isolation already holds), and a failed timer is not retried
(nothing is stored, there is no lease). A synchronous throw there escapes
to `uncaughtException` (`fatal`, exit 1), which is the documented "last
resort" of `index.ts`; the real handler (`GroupService.onTimer`) only
enqueues work in `runTimer`, so neither backend reaches this path in
production today. The memory backend is not changed (out of scope).

## Approach

### (b) Isolate each fire in the claimed batch

In `claimDue()`, wrap the `this.fire?.(...)` call in `try/catch`:

```ts
try {
  this.fire?.(namespace, groupId, kind, timer.data, () => this.consume(parsed, leaseEnd));
} catch (err) {
  // A handler bug: the rest of the batch still fires (#164); this timer
  // stays leased and runs again after its lease (ADR 0013).
  this.ctx.logger.error(
    { event: 'timer_fire_failed', kind, err: safeErr(err) },
    'timer handler failed',
  );
}
```

Same shape as the `timer_drop_failed` guard #151 added a few lines above
in the same loop.

**The throwing timer's own fate: it stays leased and runs again after the
lease (retried), it is neither released nor acked.**

- This is ADR 0013's rule for a handler that failed ("A timer whose
  handler failed runs again after the lease", class comment and the test
  "runs a timer again after its lease when the handler failed"). A sync
  throw is one more way a handler fails.
- Not released (rejected): ADR 0030's release is only for a claim whose
  **reply was lost** (nothing of it fired). Here the reply arrived and the
  handler ran. Releasing it to its due time would make a deterministic
  bug fire again at every poll (about once a second) and log an error
  each time; the lease is the backoff.
- Not acked/consumed (rejected): it would silently drop a deadline
  (max session, grace, keep-alive) on what may be a transient failure,
  and differ from ADR 0013. If the handler had already called `claim()`
  before throwing, that consume runs as usual (the handler said the
  timer is done); nothing special is needed.
- Nothing is remembered in `unanswered` (#151 RC1 still holds: only a
  call without a reply is remembered).
- The poll is no longer aborted, so `claimed` is counted correctly and a
  full batch still re-polls (`again`).

**Logging:** one `error` line per throwing fire, event `timer_fire_failed`,
fields `kind` and `err: safeErr(err)` only (error name and frames, never
the message; no namespace, group id or token, per #151 RC9). `error`, not
`warn`: it is a server bug, like `store_document_invalid` and
`timer_claim_invalid`. `timer_poll_failed` is no longer logged for this
case (it was misleading: the poll did not fail).

Update the class doc comment of `RedisTimerBackend`: "A timer whose handler
failed (or threw) runs again after the lease; a throwing handler does not
stop the rest of the batch."

### (c) Reject a negative `at`

In `parseTimer`, change the `at` check to
`typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0`, matching
`RELEASE_CLAIM` (`0 <= at <= 2^53`; `isSafeInteger` already caps the top
at 2^53 - 1). Such a timer then takes the existing C1 path: logged as
`store_document_invalid`, `ZREM`'d from the due set, never fired, group
kept. `data.at` / `data.term` are not changed (not in the spec; the grace
handler compares them with the group state).

Alternatives rejected: validating with zod (heavier, no other Redis parser
in this file does); changing `RELEASE_CLAIM` to accept negatives
(the reverse of the spec).

## Files

| File | Change |
|---|---|
| `apps/sync-server/src/storage/redis/timers.ts` | `try/catch` around `fire` in `claimDue()` with `timer_fire_failed`; `at < 0` refused in `parseTimer`; class comment and `parseTimer` comment updated |
| `apps/sync-server/test/redis-timers.redis.test.ts` | Replace the #151 RC1 throw test; extend the C1 test to `{"at":-5}`; drop the `-5` special case in the S2 test |
| `.changeset/timer-handler-throw-and-negative-at.md` | New: `'@mosherw/sync-system-server': patch` |

No other source file changes. No contract, schema, migration, dependency
or config change.

## Data model / contracts

None. The stored timer format `{at, data?}` is unchanged; a value with
`at < 0` was never written by the server (`arm` gets epoch ms).

Docker impact: none.

Docs impact: none beyond the changeset. The operator guide documents no
`timer_*` events and its lease text (lines ~502-508) is unchanged; the
class comment in `timers.ts` is the developer doc and is updated in chunk 1.

## Risks / edge cases

- A handler that throws **after** calling `claim()` inside a task: the
  consume is buffered in that task and commits with it; the catch does
  not touch it.
- A handler that throws on every call: logs one `error` per lease
  (30 s) per timer, until the group expires (keys have the group TTL,
  AC24). Bounded.
- `GroupTimers.orphan` throwing goes through the same `fire` and is
  covered.
- Rolling upgrade: an old instance still fires `{"at":-5}` once after
  the lease; a new one drops it. Either way it fires at most once (AC19).
- Redis tests are timing-sensitive on a busy machine (#110/#150): run the
  Redis suite on a quiet machine.

## Security-sensitive areas

Security-sensitive: no

Reason: (c) only narrows what the server accepts from its own stored data
(server-written, not user input; the change rejects more, it adds no
parse path); (b) adds a `try/catch` and one log line that carries `kind`
and `safeErr` only (no message, ids or tokens). No auth, endpoint,
message handler, schema, secret, crypto, PII or dependency change. AC1
(the minimatch dependency bump) is in #163, which is reviewed there.

## Implementer model

Implementer model: sonnet
Reason: two small edits in one file plus tests and a changeset, following
the existing `timer_drop_failed` guard in the same loop (#151) and the C1
invalid-timer path; no open decisions, no contracts, not security-sensitive.

## Test plan

Redis tests need Redis 7.2+ (the local Redis 3.0 is too old). Run them
against a Docker `redis:7` container named `redis-srvdeps` on host port
6391. Never touch `buildx_buildkit_sync-release0`.

```sh
# once (or `docker start redis-srvdeps` if it exists)
docker run -d --name redis-srvdeps -p 6391:6379 redis:7

# the timer suite (the file `describeRedis` skips without the var:
# apps/sync-server/test/helpers/redis.ts reads process.env.SYNC_TEST_REDIS_URL)
SYNC_TEST_REDIS_URL=redis://127.0.0.1:6391 pnpm --filter @mosherw/sync-system-server exec vitest run test/redis-timers.redis.test.ts

# the whole server suite on Redis
SYNC_TEST_REDIS_URL=redis://127.0.0.1:6391 pnpm --filter @mosherw/sync-system-server test
```

Without `SYNC_TEST_REDIS_URL` the `*.redis.test.ts` suites are skipped
locally (CI sets it and `redis-required.test.ts` fails without it), so a
plain `pnpm test` alone does not prove AC2/AC3.

| AC | Test (in `apps/sync-server/test/redis-timers.redis.test.ts`) |
|---|---|
| AC2 | **Replace** "records nothing when a handler throws after the claim reply (#151 RC1)" with "fires the rest of a claimed batch when a handler throws, and runs that timer again after its lease (#164, #151 RC1)". Same setup (`frozenEnd` throws once, `grace` normal, both due at NOW + 10; `frozenEnd` is first in the batch). Expect after `runDue()` at NOW + 10: `fired == ['frozenEnd@10', 'grace@10']`; `capture.events() == ['timer_fire_failed']` with `kind: 'frozenEnd'`; the log line does not contain `handler bug`, `G` or the token. Then: `faulty.count(RELEASE_CLAIM) == 0` (RC1: nothing remembered); at `LEASE_END - 1` nothing more fires; at `LEASE_END` (+ settle, and `LEASE_END + 60_000`) `fired == ['frozenEnd@10', 'grace@10', 'frozenEnd@30010']` (grace not again); due set empty at the end. |
| AC2 | Existing "runs a timer again after its lease when the handler failed" and "fires the rest of a claimed batch when an invalid timer cannot be dropped" stay green unchanged. |
| AC3 | Extend "drops invalid timer data and keeps the group (C1)" to a loop over `'{"at":"NaN"}'` and `'{"at":-5}'`: not fired, due set empty after the poll, group still readable, `store_document_invalid` logged. |
| AC3 | S2 loop "leaves an invalid stored timer (...) alone" (#151): remove the `value === '{"at":-5}'` special case; every value, `-5` included, is dropped after the lease and never fires (`fired == [frozenEnd@10]`). Update the comment above it. |
| AC4 | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` at the root, plus the Redis commands above. |
| AC1 | (folded into #163) `pnpm why minimatch -r` shows only >= 11.0.7 once #163 is in the base; no change here. |

## Implementation chunks

1. `fix(sync-server): keep firing a timer batch when a handler throws`
   `timers.ts` try/catch + `timer_fire_failed` + class comment; replace the
   #151 RC1 test.
2. `fix(sync-server): reject a stored timer with a negative at`
   `parseTimer` + C1 and S2 test updates.
3. `chore(changeset): add server patch for #164`
   `.changeset/timer-handler-throw-and-negative-at.md`:
   ```md
   ---
   '@mosherw/sync-system-server': patch
   ---

   A Redis timer handler that throws no longer delays the other timers claimed in the same poll by the 30 s lease; the failing timer is logged (`timer_fire_failed`) and runs again after its lease. A stored timer with a negative due time is now dropped as invalid instead of firing once after the lease.
   ```

Docs impact is none, so there is no separate docs chunk (the changeset is
the release note).
