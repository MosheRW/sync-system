# Security review (plan): #99 shared wrong-door budget and tokens.check limit

Mode: plan. Reviewed: `docs/issues/99/spec.md`, `docs/issues/99/architecture.md`,
ADR 0014, ADR 0025 (Accepted, option 1), `docs/issues/41/architecture.md`,
`docs/issues/41/security.md` (S1, S3, S4, S5, JB1-JB9), and the current code
(`joins/join-service.ts` `doorJoin`, `joins/codes.ts` `doorCodeMatches`,
`storage/redis/join-budget.ts`, `storage/redis/scripts.ts` `JOIN_BUDGET`,
`storage/redis/keys.ts`, `storage/redis/connect.ts` `send`,
`storage/redis/redis-storage.ts`, `server.ts`, `groups/group-service.ts`,
`ws/connection.ts`, `test/redis-privacy.redis.test.ts`).

**Verdict: PASS.** No critical, high or medium finding. The plan closes #41
S4: the wrong-door cap becomes 60 a minute per app across all instances,
instead of `min(60 x N, 600)`. It also settles S5 by documentation, and I
agree with keeping `tokens.check` per instance. D1-D6 are low advisories.
The required controls DB1-DB10 (section 4) join the plan. I check them in
code mode.

## 1. Assets and trust boundaries

| Asset / boundary | Notes |
| --- | --- |
| Per-app wrong-door budget (60 / 60 s) | Caps door-code guessing app-wide (#10 R1b). The per-group rotation (5 failures) and pause (3 rotations / 30 min) are already global. |
| Door code (6 digits) | Compared in process, in constant time (`doorCodeMatches`). Per the plan it never reaches Redis, logs or the new key. |
| New key `<prefix>:v1:ld:<ns>` (sorted set) | Redis trust zone. It holds the namespace, random 16-hex members and server-ms scores. TTL 60 s. At most 60 members. |
| `JOIN_BUDGET` Lua script (reused unchanged) | Already reviewed in #41 (JB1-JB4). Constant source. Every value goes in `KEYS`/`ARGV`. |
| `ZREM` refund | A new storage step on the correct-code path, before `admit`. |
| Instance clocks | The scores come from the reserving instance's clock (as in #41 S1). |
| Redis availability | The failure mode of the control (ADR 0014, ADR 0025 by extension). |

The client is untrusted. The app key is public. The namespace comes from
the group record, not from the message (`record.appNamespace`). The
door-code attempt is reached only after a valid group-code lookup, the
per-connection and global join budgets, and the pause check.

## 2. Threats (STRIDE, brief)

- **Spoofing / elevation:** a door code admitted without being compared, or
  a code compared while over budget. The plan keeps the order (budget →
  compare) inside one store call (DB2, DB3).
- **Tampering:** a client influencing which member is refunded, or the key.
  - The member is generated server-side, held in a local variable, and only
    that member is `ZREM`ed. The client controls neither the key nor the
    member.
  - The key is built through `keys.ts` with `NAMESPACE_PATTERN` (DB1).
- **Repudiation:** not relevant. The refusal log stays `{event, namespace}`.
- **Information disclosure:**
  - Door code or IDs in Redis or logs: not planned (DB7).
  - `retryAfterMs` reveals when the app's oldest charged attempt happened.
    That is the same as today in memory mode.
  - A refund failure (`1001`) only follows a correct code, but a retry is
    admitted anyway, so it is no useful oracle.
- **DoS:**
  - (a) The global lockout lever: 60 wrong codes a minute refuse method A
    app-wide (D3).
  - (b) Slots held by in-flight correct codes, or left charged by failed
    refunds (D2).
  - (c) Redis load: one script per door attempt plus one `ZREM` per correct
    code, bounded by the 600/min join budget.

### Reserve-then-refund analysis

I checked the points raised in the brief.

- **Bypass by refund.**
  - Only a `match` verdict calls `ZREM`, and only for the member that this
    call reserved.
  - A wrong code is never refunded, so the reservation is its record.
  - No client input selects a member, so slots that someone else owns can't
    be refunded.
  - `ZREM` of a member that is already gone (pruned early by a peer with a
    fast clock, or expired) returns 0 and harms nothing.
- **Bypass by failure.**
  - If the reserve fails (unavailable, reply error, bad parse, or a timeout
    whether or not the script ran), `matches()` is never called. So no
    compare happens without a slot.
  - If the refund fails, the joiner is not admitted, and the slot stays
    charged for 60 s at most. Both cases fail conservative.
  - A timed-out `ZREM` that did run frees the slot, but the joiner is still
    refused. That is conservative too, since the code was correct anyway.
- **Races across instances and groups.**
  - The reserve is one atomic script (prune, count, add, expire), so at most
    60 attempts are wrong-or-in-flight in any window, whichever instances
    receive them.
  - Between reserve and refund, other attempts only see more slots taken,
    never fewer.
  - This is the correct replacement for N2's "no `await` in the block" rule,
    which can't hold across processes.
- **Member uniqueness.**
  - 64 random bits per member. A collision (about 2^-64 per pair) makes
    `ZADD` update a score instead of adding a member, so the budget
    undercounts by one.
  - In the same unlikely event, a `ZREM` refund could also remove the twin's
    entry (one more undercount).
  - Negligible, as accepted in #41.
- **Clock skew.** The same as #41 S1. An instance whose clock is fast by `s`
  prunes the peers' entries `s` ms early, so the cap loosens by about
  `s / W`. A slow instance's entries live longer, which is conservative.
  `ZREM` is not affected by skew. This now also applies to this budget (D4).
- **Crash between reserve and refund.** The slot stays charged for 60 s at
  most, and nobody is admitted. Conservative.
- **TTL.**
  - `JOIN_BUDGET` sets `PEXPIRE W` on every accept and repairs a missing TTL
    on refusal.
  - `ZREM` never creates a key and never clears a TTL. An emptied set is
    deleted.
  - So the key is always bounded by 60 s.
- **Privacy.**
  - The key part is the namespace only, which is already in `lj:`/`lg:`/`lb:`.
  - Members are random. Scores are attempt times per app for at most 60 s.
  - The door code is compared in process only.

### `tokens.check` stays per instance: agreed

- Tokens are HMAC-SHA256 signed, so the per-app 600/min count bounds HMAC
  work per process, not guessing (#41 S5).
- A global count would let one client with the public key refuse
  `checkTokens()` on every instance with 600 checks a minute in total,
  instead of 600 on each instance.
- It would also send every junk check to Redis, which today answers none of
  them.
- The per-connection limit (10 a minute) is exact already.
- No finding, provided the operator guide states that it is per instance and
  why (DB10).

## 3. Findings

No critical, no high, no medium.

| # | Sev | Location | Issue / scenario | Fix |
| - | --- | --- | --- | --- |
| D1 | Low | architecture "JoinService change": `deps.doorBudget ?? new MemoryDoorBudget(...)` | A wiring slip (`storage.ts` → `server.ts` → `GroupService` → `JoinService`) silently brings back the per-instance budget in Redis mode, which is S4 again, with no error. The same pattern exists for `joinBudget`. | The two-instance server test (AC1) must fail if the wiring is missing. It does as planned (one budget across A and B, `ZCARD ld:app-a` = 60). Keep it in chunk 3 and don't weaken it. See DB8. |
| D2 | Low | architecture "Observable differences", "Refund fails" | In-flight correct codes hold slots, and refunds that fail under Redis stress keep slots for up to 60 s. Up to 60 failed refunds in a minute would refuse method A app-wide, correct codes included. Only Redis trouble (possibly attacker-induced load) can cause it, and in that state requests are closing with `1001` anyway. Fails conservative. | Accept. No retry loop on the refund, and no catch that admits. A failed refund ends the request with `1001` / `INTERNAL_ERROR` (DB4). |
| D3 | Low | architecture "Risks: Lockout lever now global" | Anyone with the public app key and one valid method A group code (for example a group they create) can spend the 60 wrong codes a minute for the whole app, on every instance at once. Today that takes 60 a minute on each instance. Per group, the rotation after 5 failures and the pause after 3 rotations slow a single group down, and the create budget limits fresh groups. This is the same trade as #41 S3 and #10 R1b's design. | Accept and document it ("Wrong-door budget as a lever ... on every instance", as planned). Keep the once-per-window `door_failures_app_budget_exhausted` warning per instance. |
| D4 | Low | architecture "Clock" | Same as #41 S1: a fast-clocked instance loosens the shared cap by about `s / W`. | The operator guide's NTP note must name this budget too (it says "it now covers this budget too": make the text say so). |
| D5 | Low | architecture Approach step 4 | The `ZREM` reply isn't parsed. An unexpected reply type would be ignored. | Accept integer 0 or 1 (0 = already pruned or expired, still a successful refund). Throw on anything else, so the attempt is not admitted. A Redis error reply is already a `StorageReplyError`. |
| D6 | Low | architecture "JoinService change" closure | If the compare is ever computed before `attempt()` (for example `const ok = doorCodeMatches(...)` followed by `() => ok`), a correct code is compared while over budget. That breaks R1b ("refused without being compared") and lets an over-budget attempt learn the code is right by timing or a later retry. | Keep the compare inside the callback. A test asserts that the `doorCodeMatches` spy is not called when the store returns `limited` (planned in AC1 and AC4). See DB3. |

## 4. Required controls (part of the plan)

- **DB1 Key and script.**
  - `keys.appDoorBudget(ns)` is the only way the key is built, with the
    `NAMESPACE_PATTERN` part check.
  - `KeyPartError` is tested for an invalid namespace.
  - `JOIN_BUDGET` is reused with its source unchanged (only its doc comment
    changes), so #41 JB1-JB4 hold as written.
  - No request data goes into a string concatenated for Redis.
- **DB2 Reserve before compare.**
  - `RedisDoorBudget.attempt` calls `matches()` only after
    `parseJoinBudgetReply` returned `{ok: true}`, and at most once.
  - `limited`, reply errors, parse errors and `RangeError` never reach
    `matches()`.
  - TS argument caps through `checkJoinBudget` (#41 S6).
- **DB3 No compare outside the store.** `doorJoin` passes a lazy closure.
  Nothing else in `doorJoin` calls `doorCodeMatches` or compares door codes.
  The paused → door-required → budget → compare → record order is unchanged.
- **DB4 Refund before admit, no admit on failure.**
  - `ZREM` of the same `key` and `member` that the reserve used, awaited
    before `{status:'match'}` is returned and before `host.admit`.
  - No `catch` in `RedisDoorBudget` or `doorJoin`. `StorageUnavailableError`
    → `1001` (ADR 0014 / 0025), `StorageReplyError` → `INTERNAL_ERROR` to the
    requester only (#35 C8).
  - No retry loop beyond what `link.send` already does.
  - The `ZREM` reply is parsed as in D5.
- **DB5 Wrong code stays charged.** No refund on `wrong`. An exception from
  `matches()` leaves the slot charged and is not turned into `match`.
- **DB6 Memory mode is byte-for-byte.** `MemoryDoorBudget.attempt` runs
  check, compare and record synchronously before it returns (N2). The
  existing `join-bruteforce` tests stay unedited and pass in both modes.
- **DB7 Privacy.**
  - Members come from `crypto.randomBytes(8)` as hex.
  - No door code, group code, group ID, connection ID, name or IP goes in
    the key, members or logs.
  - The store logs nothing, and errors go through `safeErr` without the key
    or member.
  - The refusal log stays `{event, namespace}`.
  - The planned privacy test (only `<prefix>:v1:ld:app-a`, members
    `^[0-9a-f]{16}$`, no door code stored) and the existing
    `redis-privacy.redis.test.ts` TTL sweep pass with the new key present.
- **DB8 No bypass, real wiring.**
  - `Storage.doorBudget` is set only by `RedisStorage`.
  - No `SyncServerOptions` or env switch.
  - The two-instance server test proves that Redis mode actually uses the
    Redis store (D1).
- **DB9 TTL and bounds.** Tests show that `PTTL ld:<ns>` is in `(0, W]`
  after each wrong attempt, that the key is gone after the window, that a
  refusal repairs a removed TTL, that a match on an empty budget leaves no
  key, and that `ZCARD` never exceeds the limit under concurrent attempts
  from two instances.
- **DB10 Docs.** The operator guide states:
  - the wrong-door budget is global, and correct codes are not charged;
  - a door attempt that can't reach Redis closes with `1001`;
  - the NTP / skew note covers this budget (D4);
  - the lockout lever applies on every instance (D3);
  - `tokens.check` per app is per instance (600 x N), with the reason;
  - the conventions row as planned.

## 5. What I will check in code mode

- `storage/redis/door-budget.ts`: DB2, DB4, DB5, DB7, line by line: member
  generation, a single `matches()` call, `ZREM` with the same key and member,
  the reply parse, no catch, no log.
- `storage/redis/keys.ts` `appDoorBudget` and `test/keys.test.ts` (DB1).
- `storage/redis/scripts.ts`: the `JOIN_BUDGET` source is unchanged (diff
  shows the comment only).
- `joins/door-budget.ts` `MemoryDoorBudget`: synchronous body, same limiter
  calls (DB6).
- `joins/join-service.ts` `doorJoin`: closure, order, no extra compare, no
  catch, `close` / `limiterSize`, `warnOnce` fields (DB3).
- Wiring in `storage.ts`, `redis-storage.ts`, `server.ts`,
  `group-service.ts` (DB8).
- Tests: parity, refund, TTL, atomic two-link, two-instance server test with
  the compare spy at 60, fail-closed for reserve and refund
  (unavailable / reply / stall), privacy, and existing suites unedited.
- Docs per DB10. `tokens.check` code is untouched.
- Scanners: gitleaks, semgrep and `npm audit` as available. No new
  dependency is expected.
