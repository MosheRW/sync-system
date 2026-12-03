# Architecture: #99 fix(server): share the per-app wrong-door budget and tokens.check limit across instances

Path: fast. Security-sensitive. No open ADR. Follow-up to #41 (security
advisories S4 and S5 in `docs/issues/41/security.md`).

## Repo layout

- Layout: `single` repo, pnpm workspace monorepo (`apps/*`, `packages/*`), no
  submodules (`git submodule status` is empty). No other repo is involved.
- Affected: `apps/sync-server` only. Checks: `pnpm --filter ./apps/sync-server
  typecheck`, `... test`, the same `test` with `SYNC_TEST_STORE=redis` and
  `SYNC_TEST_REDIS_URL` set, root `pnpm lint`, `pnpm build`.
- Docs: `docs/operator-guide.md`, `docs/conventions.md`, `.changeset/`.
- Docker impact: none. No new env variable, no image or compose change. The
  ACL example `~<prefix>:*` covers the new key; `ZREM` and the sorted-set
  commands are in `+@read +@write`, as for #41.

## Decisions

Decisions: none open.

### 1. `tokens.check`: stays per instance, documented (no Redis)

The spec leaves this to the architect. Decision: **keep the per-app
`tokens.check` budget (600 a minute) per instance and document it, with the
reason.** No ADR: the spec delegates the choice, nothing about it is
security-binding (S5: "not a guessing bound ... only a load bound"; "Keep it
listed as per instance"), and it changes no contract. The orchestrator can
still show it at Gate 2. If the user prefers global, see "Alternative" below:
the plan grows by one store and one chunk.

Why per instance:

- **What the budget protects is per process.** #7 L2 caps the HMAC work one
  app's clients can cause (operator guide, "The per-app token check budget
  caps the HMAC work"). HMAC verification runs on the instance that gets the
  request, so a per-instance cap is the right unit for that load. Tokens are
  signed (HMAC-SHA256), so a global count adds no guessing protection.
- **A global count makes the lockout lever N times cheaper.** The app key is
  public. Per instance, a flood must reach 600 a minute on **each** instance
  to refuse `checkTokens()` everywhere; global, 600 a minute in total refuses
  it on every instance at once. For a guessing bound (join budget, door
  budget) that trade is worth it; for a load bound it is not.
- **Cost of the round trip.** Today a `tokens.check` whose tokens are all
  invalid touches no storage (#5 AC15: only verified tokens lead to a group
  lookup). Global would add one Lua script call to every check, including
  refused and invalid-only ones, so floods of junk checks would start to load
  Redis instead of being answered from process memory. For valid tokens it
  is small next to the 4 reads per token (`store.get`, `ended.has`, epoch,
  `isRecoveryClosed`), but it buys nothing the load bound needs.
- **Redis load stays bounded anyway:** at most `20 tokens x 4 reads x 600 x
  N` reads per app per minute, and the per-connection limit (10 a minute)
  still applies first.

Alternative (rejected, kept for Gate 2): make it global by reusing the #41
store unchanged (`RedisJoinBudget(ctx, TOKENS_CHECK_WINDOW_MS, keys.
appTokensCheckBudget)`, key `lt:<ns>`, same script, TTL 60 s), with
`StorageUnavailableError` closing `1001` (ADR 0014). It would be one extra
chunk (`fix(server): share the tokens.check budget across instances`) and one
more two-instance test.

### 2. Redis errors: settled by ADR 0014 and ADR 0025 (no new ADR)

- **ADR 0014 (Accepted)** is the general rule: a request whose storage step
  fails closes with `1001`; the server never falls back to memory. The
  wrong-door budget step is a storage step of `group.joinByCode`, so it is
  covered without any new decision. `ws/connection.ts` already closes with
  `1001` for any `StorageUnavailableError` (or `StorageBusyError`) a handler
  throws, whatever the message type.
- **ADR 0025 (Accepted, option 1)** settles the same choice for the join
  budget, and its reasons apply word for word to the door budget: it is the
  guessing bound for 6-digit door codes, it must not loosen under Redis
  stress an attacker can cause, and the request needs Redis right before it
  anyway (the door attempt runs under the group's Redis lease, after the code
  lookup and `doors.pausedFor`). So fail-open alternatives (ADR 0025 options
  2 and 3) are already rejected by extension. The spec's acceptance criteria
  also require fail closed with `1001`.
- **Refund failure** (the one new case, see Approach): the correct-code
  refund is a storage step too, so ADR 0014 applies: `1001`, the joiner is
  not admitted, the client reconnects and retries; one slot stays charged
  for at most 60 s (fails conservative, like ADR 0025's "at most one attempt
  is charged").
- `StorageReplyError` stays `INTERNAL_ERROR` to the requester only (#35
  security C8), for both the reserve script and the refund.
- `tokens.check` gets no new Redis step (decision 1), so nothing changes for it.

## What multiplies today (findings)

| Limiter | Where | Budget / window | #99 |
| --- | --- | --- | --- |
| `wrongDoorLimiter` | `joins/join-service.ts` `doorJoin`, keyed by namespace | 60 / 60 s (`DOOR_FAILURES_PER_APP_PER_MINUTE`, `DOOR_FAILURES_APP_WINDOW_MS`) | **Moves to Redis** |
| `appCheckLimiter` | `groups/group-service.ts` `checkTokens`, keyed by namespace | 600 / 60 s | Stays per instance, documented |
| `checkLimiter` (tokens.check per connection) | same | 10 / 60 s | Exact already (a connection lives on one instance) |
| Per-group door failures, rotation, pause | `DoorStateStore` (`storage/redis/doors.ts`) | 5 / rotation, 3 rotations / 30 min | Already global |

The wrong-door budget is not a plain sliding window. `doorJoin` runs, in one
synchronous block (N2): `check` (refuse without comparing when 60 wrong codes
are in the window) → constant-time compare → `record` **only if wrong**. A
correct code is never charged; over budget even a correct code is refused
without being compared. `SlidingWindowRateLimiter.tryAcquire` (what #41
moved) records every accepted attempt, so the #41 script cannot be called
once and be done: something must undo the charge of a correct code.

## Approach

### Store interface: the whole N2 block behind one call

New `DoorBudgetStore` (in `src/joins/door-budget.ts`):

```ts
export type DoorBudgetResult =
  | { status: 'limited'; retryAfterMs: number }
  | { status: 'match' }
  | { status: 'wrong' };

export interface DoorBudgetStore {
  /**
   * One door-code attempt of `namespace` against the app's wrong-door
   * budget: refuse without calling `matches` when `limit` wrong codes are in
   * the window; otherwise call `matches` once; only a wrong code stays
   * charged.
   */
  attempt(namespace: string, limit: number, matches: () => boolean): Promise<DoorBudgetResult>;
  clear(): void;
  readonly size: number;
}
```

The store owns check, compare call and record, so N2's guarantee lives in
one place per store kind and `JoinService` cannot split it again.

### Memory (one instance, no Redis): byte-for-byte today's block

`MemoryDoorBudget(now, windowMs = DOOR_FAILURES_APP_WINDOW_MS)` wraps the
existing `SlidingWindowRateLimiter`. `attempt` runs, **synchronously** before
returning its promise: `check(namespace, limit)` → if refused,
`{status:'limited', retryAfterMs}`; `matches()` → if true `{status:'match'}`
(nothing recorded); else `record(namespace)` and `{status:'wrong'}`. Same
limiter, same `check`/`record`, no `await` inside, so N2 holds exactly as
today. Argument checks with `checkJoinBudget(limit, windowMs)` (same caps, #41
S6), throwing a rejected promise like `MemoryJoinBudget`.

### Redis: reserve, compare, refund

`RedisDoorBudget(ctx, windowMs = DOOR_FAILURES_APP_WINDOW_MS)` in
`src/storage/redis/door-budget.ts`:

1. `checkJoinBudget(limit, windowMs)`; `now = Math.floor(ctx.now())`, a
   non-negative safe integer (else `RangeError`), as `RedisJoinBudget`.
2. **Reserve:** `member = randomBytes(8).toString('hex')`; run the existing
   **`JOIN_BUDGET`** script **unchanged** on `KEYS[1] = keys.appDoorBudget(ns)`
   with `ARGV = now, limit, windowMs, member`; parse with the existing
   `parseJoinBudgetReply(reply, windowMs)`. `JOIN_BUDGET` is a generic,
   already reviewed sliding-log script (prune inclusive at `now - W`, refuse
   at `ZCARD >= limit` without writing, `ZADD` + `PEXPIRE W` on accept, TTL
   repair on refusal, wait clamped to `[1, W]`); the door budget needs exactly
   that for its reservation. Refused → `{status:'limited', retryAfterMs}`,
   `matches` is **not** called.
3. **Compare** (in TypeScript, constant time, `doorCodeMatches`, R6): call
   `matches()` once. The door code never goes to Redis.
4. **Refund on match:** `await ctx.link.send(['ZREM', key, member])`, then
   `{status:'match'}`. Only after the refund resolves does the caller admit.
   Wrong → `{status:'wrong'}` (the reservation **is** the record).

Why this keeps the cap atomic across instances: every attempt holds a slot
from its reserve until its refund, and the reserve is one Redis script, so at
most `limit` wrong-or-in-flight attempts exist in any window whichever
instance gets them. Concurrent attempts on other groups of the same app (or
on other instances) can interleave freely between steps 2 and 4: they only
see more slots taken, never fewer (fails conservative). This replaces the
"no `await` in the block" form of N2 with "one atomic reserve" in Redis mode.

Observable differences from memory, all conservative and within the spec
("same budget and window"):

- While a correct-code attempt is in flight (one compare plus one `ZREM`
  round trip, under its group lock) it holds a slot; a wrong code on another
  group in that instant may see 60 instead of 59. Never more than 60 wrong
  codes are accepted.
- The refusal's `retryAfterMs` is computed from the oldest reservation;
  after a refund it is from the oldest wrong code, as today.

Rest of the semantics, same as #41 (and the same reasons):

- **Clock:** the score is the server clock (`ctx.now()`), not Redis `TIME`,
  so `join-bruteforce.int.test.ts` "wrong door codes per app (#10 R1b, N2)"
  (manual clock, `retryAfterMs: MINUTE`, reset after `scheduler.advance`)
  runs unchanged under `SYNC_TEST_STORE=redis`. Clock skew: as #41 S1
  (clamp, NTP note already in the operator guide; it now covers this budget
  too).
- **No fence, no lease of its own:** app-scoped, like the join budget. It
  runs under the group's lease already (inside `runLocked`), which does not
  matter for correctness.
- **No catch** in `RedisDoorBudget` or `doorJoin` (ADR 0014/0025 by
  extension): `StorageUnavailableError` from the reserve or the refund goes
  to `ws/connection.ts` → `1001`; `StorageReplyError` → `INTERNAL_ERROR`.
  A reply that `parseJoinBudgetReply` does not accept throws (never an
  accidental accept). A failed reserve never reaches `matches()`.
- **Privacy:** key holds the namespace only; members are random; nothing is
  logged by the store. The door code, group code, group ID and connection ID
  never reach Redis through this key.

### JoinService change (`doorJoin`)

```ts
const expected = record.codes.doorCode;
const verdict = await this.doorBudget.attempt(
  namespace,
  DOOR_FAILURES_PER_APP_PER_MINUTE,
  () => expected !== undefined && doorCodeMatches(parsed.doorCode, expected),
);
if (verdict.status === 'limited') { /* warnOnce + rejected + RATE_LIMITED, exactly as today */ }
if (verdict.status === 'match') return this.host.admit(session, record.id, 'A', parsed.name);
// wrong: doors.recordFailure, rejected 'door_wrong', rotateDoor on 'rotate', DOOR_CODE_WRONG (unchanged)
```

- Order unchanged: paused → door code required → budget → compare →
  record. `DOOR_CODE_REQUIRED` and `JOIN_PAUSED` spend nothing, as today.
- `wrongDoorLimiter` field → `doorBudget: DoorBudgetStore =
  deps.doorBudget ?? new MemoryDoorBudget(now, DOOR_FAILURES_APP_WINDOW_MS)`.
  `close()` calls `doorBudget.clear()`; `limiterSize` adds `doorBudget.size`
  (Redis: 0). Update the N2 doc comment on `doorJoin`.
- The `door_failures_app_budget_exhausted` warning stays once per window per
  instance (`warnOnce`, conventions "Refusal logs"), `{event, namespace}`.

### `tokens.check`

No code change. `constants.ts` comment on `TOKENS_CHECK_PER_APP_PER_MINUTE`
("there is no global budget") gains "counted per instance (#99)"; that is a
comment only and rides with the docs chunk.

## Files to create / modify

All under `apps/sync-server/` unless stated.

- Create `src/joins/door-budget.ts`: `DoorBudgetResult`, `DoorBudgetStore`,
  `MemoryDoorBudget` (wraps `SlidingWindowRateLimiter`, sync body).
- Create `src/storage/redis/door-budget.ts`: `RedisDoorBudget` (reserve with
  `JOIN_BUDGET`, compare callback, `ZREM` refund; no catch, no log).
- Modify `src/storage/redis/keys.ts`: `appDoorBudget(namespace)` →
  `${base}:ld:<namespace>` with the `NAMESPACE_PATTERN` check (doc comment as
  `appJoinBudget`). `ld` = "limit door", next to `lj`/`lb`/`lg`; unused today.
- Modify `src/storage/redis/scripts.ts`: doc comment of `JOIN_BUDGET` only
  ("also the wrong-door reservation, #99"). The script source is **not**
  changed.
- Modify `src/storage/storage.ts`: `readonly doorBudget?: DoorBudgetStore`.
- Modify `src/storage/redis/redis-storage.ts`: `doorBudget: new
  RedisDoorBudget(ctx)`.
- Modify `src/server.ts`: pass `storage.doorBudget` (when set) to
  `GroupService` deps (same spread as `joinBudget`).
- Modify `src/groups/group-service.ts`: `doorBudget?` in deps, passed to
  `JoinService` (same spread).
- Modify `src/joins/join-service.ts`: `JoinServiceDeps.doorBudget?`;
  `doorJoin` as above; `close`, `limiterSize`.
- Modify `src/limits/constants.ts`: comments only (docs chunk):
  `DOOR_FAILURES_PER_APP_PER_MINUTE` "shared by every instance with Redis
  (#99)"; `TOKENS_CHECK_PER_APP_PER_MINUTE` "counted per instance (#99)".
- Tests: `test/keys.test.ts` (modify), new `test/door-budget.test.ts`, new
  `test/door-budget.redis.test.ts`.
- Create `.changeset/shared-door-limits.md` (`'@mosherw/sync-system-server':
  patch`).
- Docs: `docs/operator-guide.md`, `docs/conventions.md`.

Not touched: `src/groups/group-service.ts` `checkTokens` and its limiters,
`src/joins/join-budget.ts`, `src/storage/redis/join-budget.ts` (reused
as is), `test/join-bruteforce.int.test.ts` and every other existing test,
`docs/roadmap.md`.

## Data model

Redis only, no migration, no group document change:
`<prefix>:v1:ld:<namespace>`: sorted set, member = 16 random hex chars (one
per accepted reservation), score = attempt time (server ms). **TTL
`DOOR_FAILURES_APP_WINDOW_MS` (60 s)**, set by `JOIN_BUDGET` on every accepted
reservation and repaired on refusal; a refund only removes a member (an
emptied set is deleted by Redis; a non-empty one keeps its TTL). At most 60
members. App-scoped, not part of a group's AC24 lifetime set; 60 s is far
below any group's `E`, so "every key bounded by E" (`redis-privacy`) holds.
A prefix flush or Redis restart without persistence empties it (at worst one
extra window, as a process restart today).

Rolling upgrade: old builds count per instance, new ones in Redis; mixed
versions on one prefix are unsupported anyway (operator guide "Upgrading").

## Contracts

- Wire protocol: no change. Over budget: `RATE_LIMITED` for
  `group.joinByCode` ("Too many join attempts") with `details.retryAfterMs`,
  as today. Redis unreachable: close `1001` (ADR 0014), as any storage step.
- HTTP, env, apps config: no change; no new variable.
- Internal: `Storage.doorBudget?`, `DoorBudgetStore`; `SyncServerOptions`
  unchanged (no switch to disable or resize it; set only by `RedisStorage`).
- Logs: no new event.

## Risks / edge cases

- **Correct code while the budget is full:** refused (`RATE_LIMITED`)
  without compare, as today; the reserve refused, nothing written.
- **Refund fails** (`StorageUnavailableError`): `1001`, not admitted, one
  slot charged ≤ 60 s. A `StorageReplyError` on `ZREM`: `INTERNAL_ERROR`,
  not admitted, one slot charged. Both conservative; never admit without a
  successful refund (refund comes **before** `admit`, so a committed join
  never ends in `1001`).
- **Timed-out reserve that did run:** one slot charged, client gets `1001`
  (as ADR 0025).
- **Lockout lever now global:** one client with the public key can spend the
  60 wrong codes a minute for the app on every instance at once (before: per
  instance). Same accepted trade as #41 S3 / the create budget; docs say so.
  Join attempts and the join budget (600) are unaffected for methods B, C, D.
- **Hot key / cost:** one extra script per door attempt (only for method A
  attempts that got past the code lookup and the pause), plus one `ZREM` per
  correct code. Bounded by the 600/min join budget per app.
- **Clock skew:** as #41 S1 (clamped wait, NTP).
- **Script reuse:** `JOIN_BUDGET`'s Lua error strings say "join budget";
  they only reach `safeErr` logs as `StorageReplyError`, never the client.
  Acceptable; renaming the script would touch #41's tests for nothing.

## Security-sensitive areas

Security-sensitive: yes

- Rate limit that bounds door-code guessing on a user-input path
  (`group.joinByCode`, method A): `src/joins/join-service.ts` `doorJoin`,
  `src/joins/door-budget.ts`, `src/storage/redis/door-budget.ts`.
- Atomicity of check / compare / record across instances (N2 replaced by an
  atomic reserve plus refund).
- New Redis key on the request path: `src/storage/redis/keys.ts`
  (`appDoorBudget`, namespace part check); reuse of `JOIN_BUDGET` (constant
  script, every value in `KEYS`/`ARGV`, strict reply parse, TTL on every
  write).
- Failure mode of a security control while Redis is unavailable (ADR 0014,
  ADR 0025 by extension).
- Privacy: namespace and random members only; the door code is compared in
  process and never stored or logged.

Controls carried over from #41 (JB1-JB8) apply to the new key and store as
written; the reviewer should check them on `RedisDoorBudget`:
JB1 (key only via `keys.appDoorBudget`), JB2/JB3/JB4 (unchanged script and
parser), JB5 (random members, no logging), JB6 (budget before compare, no
catch), JB7 (ADR 0025 option 1 behaviour), JB8 (no production bypass).

## Implementer model

Implementer model: opus
Reason: security control with a cross-instance atomicity change (N2 →
reserve/refund), Redis failure paths and multi-instance tests.

## Test plan (mapped to acceptance criteria)

Run every server suite twice: memory (`pnpm --filter ./apps/sync-server
test`) and Redis (`SYNC_TEST_STORE=redis` with `SYNC_TEST_REDIS_URL`).

- **AC5 (memory mode unchanged):** no edit to existing tests.
  `join-bruteforce.int.test.ts` (in particular "wrong door codes per app
  (#10 R1b, N2)": 60 wrong across 12 groups, 61st refused with
  `retryAfterMs: MINUTE`, correct code not compared over budget, one warning,
  other app unaffected, reset after a minute; plus rotation and pause),
  `rate-limiter.test.ts`, `join-budget*.test.ts` pass in both modes.
- **New `test/door-budget.test.ts` (memory unit):** `MemoryDoorBudget`:
  wrong codes charged to the limit, then `limited` with the limiter's
  `retryAfterMs` and `matches` **not called**; a match charges nothing; the
  window slides; `matches` is called exactly once per non-limited attempt;
  the body is synchronous (an attempt's charge is visible to a second
  `attempt` started before the first promise is awaited); `clear`, `size`;
  invalid limit/window rejected.
- **New `test/door-budget.redis.test.ts` (`describeRedis`), unit part**
  (pattern: `join-budget.redis.test.ts` `instance()` helper):
  - *Parity:* `RedisDoorBudget` and `MemoryDoorBudget` with the same manual
    clock and a small limit (e.g. 3 per 1000 ms) give the same results for
    one sequence of wrong / correct / limited attempts and times.
  - *Refund:* after a match `ZCARD ld:<ns>` is unchanged; a match on an
    empty budget leaves no key.
  - *TTL (AC3):* after each wrong attempt `PTTL ld:<ns>` is in `(0, W]`;
    with a short window the key is gone after it; a TTL removed by hand is
    repaired on the next refusal.
  - *Atomic across instances:* two `RedisDoorBudget`s on one prefix (two
    links), limit 3: concurrent `Promise.all` of 10 wrong attempts split over
    both → exactly 3 `wrong`, 7 `limited`; `ZCARD` 3.
  - *Privacy:* the only key written is `<prefix>:v1:ld:app-a`; members match
    `^[0-9a-f]{16}$`; no door code in any stored value.
- **Two-instance server test (AC1)**, in the same file (pattern: "the
  per-app join budget across instances (#41)"): two `startTestServer({
  redisPrefix })` on one prefix, real clock. Create 13 method A groups
  (alternating instances). 12 groups × 5 wrong door codes (`wrongDoor`
  helper as in `join-bruteforce`), groups 1-6 attempted on A and 7-12 on B,
  fresh connections (≤ 10 attempts each): all 60 are `DOOR_CODE_WRONG`.
  Then group 13: a wrong code on A **and** a wrong code on B each get
  `RATE_LIMITED` with `0 < retryAfterMs <= 60_000`, and the correct door code
  on B too; the `doorCodeMatches` spy count stays 60; `ZCARD ld:app-a` is 60;
  each instance logs `door_failures_app_budget_exhausted` once, namespace
  only. A method A attempt in a second app still gets `DOOR_CODE_WRONG`.
  Plus: before spending, one correct-code join succeeds and leaves `ZCARD`
  unchanged.
- **Fail closed (AC4)** (pattern: "a join while the budget step fails (#41
  ADR 0025)", `TcpProxy` + spy on `link.script` / `link.send`, matching the
  door call by its `ld:` key so the join budget call still runs):
  - reserve throws `StorageUnavailableError` → `1001`,
    `storage_unavailable_closed` `{event, type}` only, `doorCodeMatches` not
    called, no door failure recorded for the group;
  - reserve throws `StorageReplyError` → `INTERNAL_ERROR`, connection open,
    not compared;
  - refund (`ZREM`) throws `StorageUnavailableError` on a correct code →
    `1001`, not admitted (the joiner gets no `group.joined`, the roster is unchanged);
  - real stall through `TcpProxy` during a method A attempt → `1001`; no
    door code in the logs.
- **`test/keys.test.ts`:** `appDoorBudget(NS)` is `sync:v1:ld:<NS>`; an
  invalid namespace throws `KeyPartError`.
- **Existing Redis privacy tests** (`redis-privacy.redis.test.ts`) pass
  unchanged with the new key present.
- **AC2 (`tokens.check`):** documented as per instance with the reason
  (docs diff review); existing tokens tests unchanged.
- **AC6 (docs):** review of the operator-guide diff.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test` (both stores),
  `pnpm build`; no new dependency.

## Docs impact

- `docs/operator-guide.md` (minimal edits; PR #111 also edits this file
  around lines 964-1300, so stay out of that range):
  - Limits table (~line 580): "Wrong door codes per app (60 a minute)" →
    **Global**; split "`tokens.check`, QR tickets, recreations, code
    rotations" so `tokens.check` reads "Per instance (per connection: exact;
    per app: 600 per instance)".
  - Paragraph after the table (~line 597): replace "The per-app wrong-door
    budget and `tokens.check` stay per instance ..." with: the per-app
    wrong-door budget (60 a minute) is also counted once in Redis
    (`ld:<namespace>`), correct codes are not charged, and a door attempt
    whose budget step cannot reach Redis closes with `1001`; `tokens.check`
    stays per instance because it bounds per-process HMAC work, not
    guessing (tokens are signed), so with N instances an app can make up to
    `600 x N` checks a minute.
  - Token-check paragraph (~line 377): add "counted per instance" to the
    600-per-app sentence.
  - Guessing math (~line 703): "At most 60 wrong door codes per app per
    minute" add "(on all instances together)".
  - "Wrong-door budget as a lever" (~line 724): add "on every instance".
  - Line ~502 ("Limits stay per instance: ... token-check budget ...") stays
    correct; unchanged.
- `docs/conventions.md`, "Sync server storage" table: one row
  "Wrong-door budget (#99)": per app in Redis (`ld:<ns>`), reserve with the
  `JOIN_BUDGET` script, constant-time compare in process, `ZREM` refund on a
  correct code; `StorageUnavailableError` closes `1001` (ADR 0014, 0025); and
  "`tokens.check` per app: per instance (load bound, #99)".
- `.changeset/shared-door-limits.md`: server `patch`, one paragraph.
- `src/limits/constants.ts` comments (above).
- `docs/roadmap.md`: not edited.

## Implementation chunks

1. `refactor(server): put the per-app wrong-door budget behind a store`
   (`joins/door-budget.ts` with `MemoryDoorBudget`, `JoinService.doorJoin`,
   `JoinServiceDeps`/`GroupService` deps; memory behaviour unchanged;
   `test/door-budget.test.ts`)
2. `feat(storage): add the redis wrong-door budget`
   (`keys.ts` `appDoorBudget`, `storage/redis/door-budget.ts`, `JOIN_BUDGET`
   doc comment; `test/keys.test.ts`; unit part of
   `test/door-budget.redis.test.ts`)
3. `fix(server): share the per-app wrong-door budget across instances`
   (`storage.ts`, `redis-storage.ts`, `server.ts` wiring; the two-instance
   server test)
4. `test(server): close door attempts with 1001 when the door budget is unreachable`
   (fail-closed tests; test only, no code change expected)
5. `docs(server): document which limits are shared across instances`
   (`docs/operator-guide.md`, `docs/conventions.md`, `constants.ts`
   comments, `.changeset/shared-door-limits.md`)
