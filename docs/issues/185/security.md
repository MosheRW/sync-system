# Security review (plan): finished button (#185)

- Mode: plan, round 1
- Inputs: [`spec.md`](spec.md), [`design.md`](design.md),
  [`architecture.md`](architecture.md),
  [ADR 0039](../../decisions/0039-finished-flags-on-the-group.md) (Proposed),
  and the code the plan touches (`groups/group-service.ts` `asLeader` /
  `asMember` / `update` / orphan sweep, `groups/group-lock.ts`,
  `groups/keyed-lock.ts`, `storage/redis/lease-lock.ts`,
  `storage/redis/document.ts`, `lifecycle/leader-controls.ts` `setLock`,
  `limits/rate-limiter.ts`, `limits/constants.ts`, `ws/connection.ts`,
  `compose.redis.yaml`, `docs/operator-guide.md`).
- **Verdict: PASS** (0 critical, 0 high, 2 medium, 4 low). The plan's
  authorization, validation and data-minimization design is sound. The
  required controls below are part of the plan; code mode checks each one.

## 1. Assets and trust boundaries

| Asset | Where | Who may see / change it |
|---|---|---|
| A member's finished flag (participant ID in `pids`) | group record; Redis position key in Redis mode | changed only by that member's own attached session; seen by nobody (server internal) |
| The count `(finished, total)` | computed under the group lock | the **current leader** only |
| `enabled` (the switch) | group record; Redis document; leader recovery token store | changed by the current leader only; `enabled` and `round` visible to members |
| Group lock / Redis lease | per group, per instance queue + Redis lease | shared by every task of the group (availability) |

Trust boundaries: member socket -> server (untrusted input: `finished`,
`round`); leader socket -> server (`keepFinished`, switch,
`group.resume.finishedEnabled`); instance <-> Redis (pub/sub effects,
stored position key); server -> leader (count frames).

## 2. Threats (STRIDE, brief)

- **Spoofing**: a member sets or clears another member's flag by naming a
  participant ID. Mitigated by design: the message carries no ID; the pid
  comes from the session (C2).
- **Tampering**: a press carried over to a new page (race with a page
  move); a future `round` that is applied later. Mitigated by the round
  rule with exact equality under the lock (C4).
- **Repudiation**: n/a (anonymous by design; nothing is logged on purpose).
- **Information disclosure**: who pressed reaching the leader, other
  members, logs, metrics, error details, pub/sub or Redis; the count
  reaching members (via acks, errors, `finished.changed`, `group.joined`,
  or a stale leader session). Mitigated by C6, C8, C9; residual
  inference risk in F2.
- **Denial of service**: many presses serialized on the group lock /
  Redis lease delay the leader's page turns or close its socket (F1);
  count floods to the leader (coalescer, C10); limiter or timer memory
  growth (F4, C3, C10).
- **Elevation of privilege**: a member using `finished.enable/disable`
  or `keepFinished`; a member or old leader session acting after a
  handoff; a member's `group.resume` setting `finishedEnabled`. Mitigated
  by C2, C5, C11.

## 3. Findings in the plan

No critical or high findings.

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| F1 | **Medium** | architecture.md 5.2 and 9 "Lock load"; `storage/redis/lease-lock.ts` | **No per-group bound on presses.** Every press is one locked group task. Each connection's frames run one at a time, so the queue depth per group is at most the member count (default `maxGroupSize` 30, ceiling 100), but a burst is 10 presses per connection with no spacing: 100 connections can queue about 1000 tasks within seconds. In memory mode that is cheap. In Redis mode with several instances, each task is a lease `SET NX`, a preload, a commit and a release (about 4 to 5 round trips), and the lease is a spin lock with jittered back-off, not fair: the leader's `position.update` waits behind its own instance's queued presses, then competes for the lease. Past `GROUP_LOCK_WAIT_MS` (5 s) it fails with `StorageBusyError`, which **closes the requester's (the leader's) connection with 1001**. A member who joins a group with several scripted connections, or a large group pressing together, can delay page turns or knock the leader off (it can resume). Needs membership and a multi-instance Redis deployment for the worst case. | Add a per-group, per-instance cap checked **before** the lock, after the per-connection one, e.g. `FINISHED_SETS_PER_GROUP_PER_SECOND = 20` (sliding window, key `namespace:groupId`, reply `RATE_LIMITED` with only `retryAfterMs`, forgotten on group end). A real group of 30 to 100 people pressing once per page never reaches it. **This adds a bound that Gate 1 decision 3 did not list ("only the per-connection limit bounds a member")**, so the user decides at Gate 2. If the user declines, keep the plan, say so in the operator guide's limits section, and add a server test that a leader `position.update` is answered while 100 members press at full rate (memory store). |
| F2 | **Medium** | spec "Privacy", ADR 0039 C2, architecture 5.1 count rules | **The count can de-anonymize members.** It is exact and the leading edge is sent at once, and the leader sees the live roster. (a) With `total = 1` the count names the one member. (b) When a member who pressed disconnects or is removed, the leader gets `finished - 1` and `total - 1` together with the roster change, so it learns that member had pressed. A leader can force (b) with `member.remove`. (c) Timing: a count change right after a member visibly acts. This works against user story 5 ("the leader and others cannot tell who is slower"), and members may be minors. | No change to the wire contract is required. Required now: document the limit honestly in `docs/protocol.md` ("Finished flags") and the operator guide's privacy notes (the count is anonymous, not unlinkable in small groups). Optional, a user decision at Gate 2 (design impact): hide the count while `total < 2`, the way it is already hidden at 0. |
| F3 | Low | ADR 0039 A1; spec Privacy AC "in memory only, nothing written to disk" | In Redis mode, A1 puts `pids` in Redis. That meets "memory only" only when Redis runs without RDB/AOF and with `/data` on tmpfs. The shipped `compose.redis.yaml` and `compose.multi.yaml` do this, and the operator guide recommends it, but an operator's own Redis may persist. The extra exposure is small: the same participant IDs, with display names, are already in the roster in the same store. This is not a vulnerability; it is a reading of the requirement. | The user confirms at Gate 2 that "in memory" covers "in the group's ephemeral Redis store" (already an open question in `STATE.md`). If not, choose A2. Either way, the operator guide's "what Redis holds" list names the finished flags (planned). |
| F4 | Low | architecture 5.2 / 6 (`finished.ts`) | The per-connection limiter is keyed by connection ID. The plan does not say it is forgotten on disconnect, and `SlidingWindowRateLimiter` keeps a key until `forget`. Keys from closed connections pile up (slow memory growth over the process's life). | `forget(connectionId)` on disconnect, next to `checkLimiter`/`recreateLimiter`/`createLimiter` (`group-service.ts` ~2654), and `clear()` on close (C3). |
| F5 | Low | architecture 4, Redis encoding ("`pids` ... no length cap of its own") | The decoded `pids` array has no length cap. A corrupt or oversized value makes every decode and intersection do extra work. Anyone who can write Redis can already rewrite the group, so this is hygiene only. | Cap `pids` in the zod decoder (e.g. `.max(MAX_GROUP_SIZE_CEILING limit + 2)` or a fixed 1024), then intersect with members as planned (C8). |
| F6 | Low | architecture 5.3 (client `count`) | After a leader is demoted (handoff, take-back, supersede), the client's `GroupState.finished.count` could keep the last leader count unless it is cleared. The data was legitimately seen as leader, but a member view must never show a count. | Set `count = null` whenever the role is no longer leader, and do not keep `count` in recovery state (C12). |

## 4. Required controls (part of the plan)

C1. **Validation at the boundary** (`packages/protocol/src/schemas.ts`):
`finished.set` = `{ type, reqId?, finished: z.boolean(), round:
z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }`.
`Infinity`, floats, strings, negatives and a missing field are
`INVALID_MESSAGE`. `finished.enable/disable` take no fields.
`position.update.keepFinished` and `group.resume.finishedEnabled` are
`z.boolean().optional()`. Any extra field (`participantId`, `groupId`,
`count`) is ignored and never read by the server.

C2. **Authorization for `finished.set`** (`groups/finished.ts`):
- The participant ID comes only from the session (`owned(session)`),
  never from the message.
- Groupless, parked or pending: `NOT_IN_GROUP` without the lock. (Do not
  reuse `asMember` as it is: it answers `NOT_ALLOWED` with the
  `leader.takeBack` kind.)
- Under the lock: re-read the record, re-check that `owned(session)`
  still maps to that group (a replaced or resumed-elsewhere session gets
  `NOT_IN_GROUP`), that the pid is in `participantIds` and attached, and
  that `pid !== record.leaderId` (`NOT_ALLOWED`). The leader check runs
  **under the lock**, so a press racing a handoff never sets a flag for
  the new leader.

C3. **Per-connection rate limit** before the lock and before any store
read. It is charged for every request that will take the lock (including
no-ops, stale rounds and feature-off presses). Rejected requests never
take the lock. Reply `RATE_LIMITED` with `details` holding only
`retryAfterMs`. Key = connection ID; `forget` on disconnect, `clear` on
close (F4). If F1's per-group cap is accepted, it runs right after this
check, also before the lock.

C4. **Round rule**: the flag changes only when `enabled` and
`message.round === record.finished.round` (**exact equality**: a future
round is never stored or applied later). Otherwise reply `finished.ack`
with the server's values and make no state change, no count and no write.
`round` is raised only by the server.

C5. **Switch** (`finished.enable/disable`) through `asLeader` (`NOT_LEADER`
for members, including the vice), with its per-group limiter **inside** the
locked task like `setLock`. The limiter is forgotten on group end
(`leader-controls.ts` ~356) and cleared on close. Add it to the
`roles-matrix` test.

C6. **Only two numbers, only to the current leader**:
- `finished.count` = `{ type, groupId, finished, total }`, where
  `finished = |pids ∩ members|` and `total = |members|` (`participantIds`
  minus `leaderId`).
- Sent through the leader recipient resolved from the record read under
  the lock (the trailing coalescer task re-reads it). Never sent to the
  vice, members, a parked or displaced leader session, or while disabled.
- `finished.ack`, `finished.changed`, `group.joined.finished`,
  `position.updated.finishedRound`, error replies and `LeaderState` carry
  only `enabled`, `round` and the requester's own flag: **never a count
  and never a pid**.
- Remote (pub/sub) effects carry only these frames. No pid list is ever
  serialized into a client frame or an effect (pick fields explicitly; do
  not spread the record's `finished` object).

C7. **Pruning on every detach** (spec: nothing kept after the connection
closes):
- Remove the pid from `pids` in the store-level `removeParticipant` (both
  stores), or in every caller. The callers are the disconnect paths
  (`group-service.ts` ~839, ~2640, ~2691, which includes the **orphan
  sweep** of a dead instance), `group.leave` (~1807), `member.remove`,
  `applyBlockList`, member resume or replace (`memberResume`,
  `commitJoin`, `admitParked`, `admitRemote`), and every leadership change.
- Keep the intersection with members at count time as the second guard.
- Unit tests for the invariants in architecture 4.

C8. **Redis**:
- `round` and `pids` live only in the existing position key, and
  `enabled` only in the document, both under the group's TTL and deleted
  with the group. No new key.
- The decoder caps `pids` (F5) and defaults missing fields.
- Extend `redis-privacy.redis.test.ts`: the flags are gone after the
  group ends and after a member detaches.

C9. **No logs, metrics or error details** carry a pid, a flag, a `round`
or a count for this feature. The only new log lines are
`finished_enabled`/`finished_disabled` with `namespace` and `groupRef`.
Any error thrown inside `finished.ts` must not embed record data (it
reaches `queue_error` through `safeErr`). Extend the redaction/privacy
tests to cover a full press/reset/disconnect run (planned).

C10. **Coalescer bounds**:
- At most one timer per group per instance, `unref`'d, cleared on group
  end (`forget`) and on server close.
- The trailing send is a locked task that re-reads the record and sends
  nothing when the numbers did not change, the feature is off, or the
  leader is not online.
- No per-member or per-press state outside the record.

C11. **`group.resume.finishedEnabled`** is honoured only when a leader's
recovery recreates a missing group. It is ignored on a member resume and
when the group still exists (it never overrides live state).

C12. **Client**:
- `Recovery.finishedEnabled` is validated as a boolean on read (invalid:
  dropped, default `true`).
- `count` is kept only while the role is leader and set to `null` on
  demotion (F6). It is never persisted.
- `round` stays private to the client and is never logged.

C13. **Docs**: `docs/protocol.md` (rules, errors, limits, the
de-anonymization caveat from F2) and `docs/operator-guide.md` (limits,
"what Redis holds", the no-persistence advice now also covering finished
flags).

## 5. Advisories for Gate 2 (user decisions)

1. **F1**: add a per-group, per-instance press cap (recommended: 20 per
   second per group) in addition to Gate 1's per-connection limit? It is a
   small change to decision 3. Side effect: a member who hits the cap
   learns only that the group is busy.
2. **F2**: hide the leader's count while `total < 2` (optional; the
   documentation part is required either way).
3. **F3**: confirm "in memory" covers the ephemeral Redis store (ADR 0039
   A1), or choose A2.

## 6. What code mode will check

- Schemas and tests for C1, including `Infinity`, float and negative
  `round`, and extra `participantId` ignored.
- `finished.ts`: guard order (session check, then rate limits, then lock,
  then role re-check under the lock), the exact round equality, and the
  feature-off ack with no write.
- Every detach path prunes `pids` (grep `removeParticipant`, leadership
  changes, the sweep), plus the invariant tests.
- Every frame built for the feature: field lists picked explicitly; no
  count to non-leaders; no pid anywhere. This includes pub/sub effects and
  `group.joined` / `LeaderState` builders.
- Limiter `forget`/`clear` on disconnect, group end and close; coalescer
  timer cleanup.
- Redis encoding: TTL, cap, defaults, the privacy test.
- Logs: no new fields besides `namespace`/`groupRef`; redaction tests.
- `group.resume.finishedEnabled` scope (leader recreation only).
- The client clears `count` on demotion; recovery field validation.
- Whatever Gate 2 decides on F1/F2, implemented and tested.
- Scanners: gitleaks, semgrep, `pnpm audit --audit-level=high` (no new
  dependency is planned; any new one is reviewed).
