# Security review (plan): #151 release a timer claim whose reply was lost

Mode: plan, round 1. Reviewed: `docs/issues/151/spec.md`,
`docs/issues/151/architecture.md`, ADR 0030 (Proposed), ADR 0013, ADR 0014,
ADR 0010 (one endpoint), and the current code
(`storage/redis/timers.ts`, `storage/redis/scripts.ts` `CLAIM_DUE` and
`COMMIT` `consume`, `storage/redis/connect.ts` `command()` / `replace()` /
`script()` / `classify()`, `storage/redis/redis-storage.ts` `onRecovered`,
`storage/redis/keys.ts`, `storage/redis/ended.ts`, `limits/constants.ts`,
`test/redis-privacy.redis.test.ts`). Static review only; no Redis run.

**Verdict: PASS.** No critical or high finding. The exactly-once argument
holds. `fire()` runs only after `link.script(CLAIM_DUE)` resolves, and a
timed-out reply is dropped by `Promise.race`, after which the connection is
destroyed. So a claim recorded as unanswered fired nothing. The release
needs both the claim's lease-end score and its token, and every new-version
claim overwrites the token. Because of that, another instance's lease is
never released, not even at the same millisecond or under clock skew. A
stale claim that runs late in Redis (the platform-dependent queued-command
case) only falls back to today's 30 s lease, never to a double or early
fire. Two medium findings (S1, S2) are about the release step failing
deterministically, and they become required controls. Four low advisories
follow.

## 1. Assets and trust boundaries

| Asset / boundary | Notes |
| --- | --- |
| Exactly-once timer firing (AC19) | Grace handoff, max session, frozen end, keep-alive, door-pause end. A double fire means two handoffs or two prompts, or a group ended twice. An early fire cuts a grace or session short. |
| `due` sorted set (`<prefix>:v1:due`) | Shared by all instances. A score is either the due time or a lease end. |
| Group timer hash (`<prefix>:v1:t:<ns>:<gid>`) | Gets a new field `claim:<kind>` that holds a random token. TTL = group end bound. `DEL` at group end (`ended.ts`, `clearGroup`). |
| `CLAIM_DUE` (changed), `RELEASE_CLAIM` (new), `COMMIT` consume (changed) | Lua that runs in the Redis trust zone. Hash keys are built from due-set members, which only ever hold members checked by `keys.ts`, as today. |
| In-process `unanswered` list | Holds `{token, leaseEnd}`, at most 16 entries, each for at most one lease. Never persisted. |
| Instance clocks | `now` and `leaseEnd` come from the instance clock (ADR 0013, NTP assumed). |

No client input reaches the new code. Every value is built by the server.
The token is not a secret: it only proves ownership between our own
instances. The threats are races, corrupted or hostile Redis data
(defence in depth, security C1), mixed versions, and self-inflicted load.

## 2. Threats (STRIDE, brief)

- **Tampering / integrity (double fire):** a release that moves a member
  another claimer is still firing. The two checks (score = `leaseEnd`,
  token = this claim's token) block it. A residual coincidence exists only
  with old-version claimers (L3).
- **Tampering (early fire):** a release that sets a score earlier than the
  timer's real due time. The release restores the stored `at`. A re-armed
  timer has a different score and is skipped. A re-arm to exactly
  `leaseEnd` is a no-op. No early path found.
- **Denial of service:** a release that fails every time (a script error on
  bad data, a reply error), so this instance's poll returns before it
  claims anything, every second, for up to 30 s (S1). Unbounded scan or
  write work in the new script (S2, L2).
- **Information disclosure / privacy (AC24):** the new field outlives the
  group, holds user data, or shows up in logs. The plan keeps it inside the
  existing hash, which has the group's TTL and is deleted at the end. The
  token holds no user data. Logs carry counts only (RC9).
- **Repudiation / elevation:** not applicable. No auth, endpoint, or
  message change.

## 3. Findings in the plan

| # | Severity | Location | Issue / attack scenario | Fix |
|---|---|---|---|---|
| S1 | Medium | architecture.md Approach 3; ADR 0030 Decision | "If it throws, keep the entry, log `timer_poll_failed` and return": a **deterministic** release failure, i.e. a `StorageReplyError` such as a Lua runtime error on one corrupted timer value, a `WRONGTYPE`, or a script bug, is retried every poll until `leaseEnd`. Each time the poll returns **before** `CLAIM_DUE`. For up to 30 s this instance then claims no timers and frees no expired live members, for any group. Other instances still claim, but a single-instance deployment stops firing all timers for 30 s. That is worse than today's bound for every timer except the lost ones. | Only a `StorageUnavailableError` (link down) keeps the entry and returns. On any other error, drop the entry (that claim falls back to the ADR 0013 lease), log a warn **without** the token, and continue to `CLAIM_DUE` in the same iteration. See RC5. |
| S2 | Medium | architecture.md Approach 4 (`RELEASE_CLAIM`); test 8 | "If `at` is a number" is too weak. Redis's lua-cjson decodes the bare literals `NaN`, `Infinity` and hex numbers, and `cjson.decode('5')` returns a number, so `t.at` then raises "attempt to index a number". On corrupted or hostile data the plan's script would either error (then S1 applies) or `ZADD` a non-finite score. `ZADD nan` is a script error. A `+inf` member is never claimed again, so it is not dropped by C1 and lingers until the group-end `ZREM`. Test 8 only covers a string `"NaN"`, which never reaches the number branch. | Decode inside `pcall`. Require `type(t) == 'table'`, `type(t.at) == 'number'`, `t.at == math.floor(t.at)` (this rejects NaN), and `0 <= t.at <= 2^53` (this rejects ±inf). If any check fails, leave the member alone (its lease ends, then C1 drops it). Extend test 8 with values whose `at` is a bare `NaN`, `Infinity` or `1e400`, a JSON number body (`5`), a JSON array, and a missing value. Assert no error, nothing moved, and the claim in the same poll still runs. See RC6. |
| L1 | Low | architecture.md Approach 5 ("A re-arm leaves a stale token, harmless") | A stale `claim:<kind>` token is harmless only while every claimer overwrites it. During a rolling upgrade, an **old-version** claimer leaves it in place. Scenario: A's claim T1 loses its reply; the timer is re-armed; an old-version instance B, whose clock is behind by exactly the right number of ms, claims it with `now_B + 30 s == L1`. A's release then matches both score and token and moves B's in-flight timer back: a double fire. This needs a rolling upgrade, a lost reply, a re-arm in that window, and a 1 ms skew coincidence. | In `arm()`, also `HDEL claim:<kind>` (same step as the `HSET`). Then a re-arm on a new instance removes the stale token, and only old-version arms can leave one. Cheap; recommended. |
| L2 | Low | architecture.md Approach 4 | `ZRANGEBYSCORE due leaseEnd leaseEnd` has no `LIMIT`. The members at one exact ms are this claim's batch (at most 64), other instances' same-ms claims, and timers armed at that ms. That is small in practice, but one Lua call should do bounded work (as #47 did for `CLAIM_DUE`). | Add `LIMIT 0 <n>` with `n` well above `CLAIM_BATCH` (for example 4 x 64), or document why the range is bounded. If you add a limit, members left over fall back to the lease. That is safe. |
| L3 | Low | architecture.md Approach 1 (`CLAIM_DUE` writes) | The plan doesn't fix the write order inside `CLAIM_DUE`. If the script fails between `ZADD XX lease` and `HSET claim:<kind>`, the member is leased with no token (or an old one). The release can't find it, so it waits the full 30 s lease. That is only the old bound, but avoidable. | Write `HSET claim:<kind> token` **before** `ZADD XX lease` for each member. A failure in between then leaves a token without a lease, which is harmless. |
| L4 | Low (info) | `RELEASE_CLAIM`, `CLAIM_DUE` | Both scripts touch hash keys that are not declared in `KEYS` and have no hash tags. This is fine on the single endpoint of ADR 0010, but would break on Redis Cluster. It is an existing pattern, not new risk. | No change. Keep the ADR 0010 "one endpoint" assumption. If Cluster support is ever added, these scripts need hash tags or declared keys. |

No critical or high finding. Token entropy is fine: `randomBytes(6)` gives
48 bits from `crypto`. The token is never used alone; it only counts
together with an exact ms score match. It is not a secret, and passing it
in `ARGV` (visible in `SLOWLOG` / `MONITOR`) is acceptable.

## 4. Required controls (part of the plan; checked in code mode)

- **RC1. Record only an unknown claim reply.** The `try` that records
  `{token, leaseEnd}` wraps **only** the `link.script(CLAIM_DUE, ...)`
  call. No error after the reply resolves records anything: reply parsing,
  `timer_claim_invalid`, a `ZREM` failure, or `fire()` throwing
  synchronously. `fire()` is never called on a path where an entry was
  recorded.
- **RC2. Exact values.** The recorded `leaseEnd` is the same number whose
  `String()` was sent as `ARGV[3]`. The release sends the same string, and
  the token is the same string as `ARGV[6]`.
- **RC3. Release is double-checked and atomic.** `RELEASE_CLAIM` moves a
  member only if its score equals `leaseEnd` **and**
  `HGET hash 'claim:'..kind == token`. It uses `ZADD XX`, so it never
  creates a member, and `HDEL`s the token in the same branch, all in one
  script. It writes nothing else and never `HSET`s.
- **RC4. Every claim overwrites the token.** `CLAIM_DUE` writes
  `claim:<kind>` for every member it leases. It writes only in the branch
  where `HGET` found the timer data, so it never creates a key without a
  TTL. See L3 for the write order.
- **RC5. Release error policy (S1).** A `StorageUnavailableError` keeps the
  entry and ends the poll. Any other error drops the entry and the poll
  goes on to `CLAIM_DUE`. An entry with `leaseEnd <= now` is dropped
  without a call. The list is capped at 16, and when it is full the oldest
  entry is dropped first. At most one release call per entry per poll
  iteration.
- **RC6. Hostile or invalid stored data (S2, C1).** `RELEASE_CLAIM` never
  raises a Lua error on any stored value and never writes a non-finite or
  non-integer score. It checks as in S2.
- **RC7. Token cleanup.** `COMMIT` `consume` deletes the kind and
  `claim:<kind>` in its matched branch. `clear()` deletes `claim:<kind>`.
  `clearGroup()` and `ended.ts` `DEL` the whole hash (unchanged). No new
  key: the token lives only in the existing timer hash.
- **RC8. Single flight.** The release runs inside `pollLoop` (behind the
  existing `polling` guard), before `CLAIM_DUE` and after the `connected`
  check, never from another entry point.
- **RC9. Logs.** `timer_claim_released` (debug) and any new warn carry
  counts and an event name only. No token, member, namespace, group ID or
  `leaseEnd`. Errors go through `safeErr`.
- **RC10. Token source.** `crypto.randomBytes`, never `Math.random`.
- **RC11. Tests that prove the controls** (in addition to plan tests 1-8,
  which I accept):
  - (a) S2 values (bare `NaN`, `Infinity`, `1e400`, a JSON number body, an
    array, a missing value) with a matching token. Assert no error, nothing
    moved, and other due timers still fire in the same poll.
  - (b) RC5: a `RELEASE_CLAIM` that fails with a `StorageReplyError`. Assert
    the entry is dropped and another due timer is still claimed and fired
    in the same poll.
  - (c) The late stale claim: after the release dropped its entry (nothing
    moved), run the same `CLAIM_DUE` call (same token, same `now`) for
    real. Assert the timer then fires once, after the lease, never twice.
  - (d) Mixed version: a member at the same `leaseEnd` claimed by the
    **old** `CLAIM_DUE` text (no token write). Assert A's release leaves it
    alone (score and hash unchanged).
  - (e) AC24 with a lost claim: lose a claim reply, end the group, then
    dump the prefix (as `redis-privacy`). Assert no key, field or due member
    is left with the group ID, and no `claim:*` field anywhere.
  - (f) RC1: `fire` throwing synchronously for the first timer of a batch
    records nothing, and a later poll does not fire either timer again.
  - Plan test 2 must assert B's member keeps **both** its score and its
    token, and that X fires exactly once in total across both backends.

## 5. What I will check in code mode

- RC1-RC10 in `timers.ts` and `scripts.ts`: the exact `try` scope, the
  error classes in the release step, the order of release and claim in
  `pollLoop`, the Lua checks, the `ZADD XX`, the write order, and the
  `HDEL`s in `consume`, `clear()` and (if L1 is adopted) `arm()`.
- Tests RC11(a)-(f) and plan tests 1-8 exist and assert counts of fires,
  not only "fired".
- The `redis-privacy` and AC24 TTL tests are unchanged and pass. No new
  key prefix appears in `keys.ts`.
- Logs: grep the new code for `token`, `member`, `groupId`, `leaseEnd` in
  logger calls.
- No dependency change (`package.json` and lockfile untouched). gitleaks,
  semgrep and `npm audit` as available.
- The operator guide and ADR 0030 state the bound: ADR 0013's lease bound
  stays the worst case.
