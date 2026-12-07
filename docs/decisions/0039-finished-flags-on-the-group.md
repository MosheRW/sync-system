# 0039. Finished flags: a member message, flags on the group, counts to the leader

- Status: Accepted
- Date: 2026-12-08
- Issue: #185

## Context

#185 adds a "finished" button for members and an anonymous `N/T finished`
count for the leader. Settled at Gate 1 (`docs/issues/185/spec.md`):

- One flag per member connection, kept by the server; the leader gets only
  the two numbers (finished, connected members), never who.
- Free toggle; a per-connection rate limit is the only bound on presses.
  Count updates to the leader are bounded (coalesced).
- Flags reset whenever the leader moves page (returning starts at 0); a
  member's flag is cleared on disconnect and is unpressed on resume.
- On by default; the leader switches it on and off live; the setting
  survives handoff and leader resume. While off, the server silently
  ignores member presses.
- Nothing persisted or logged.

Forces from the code as it is:

- Today members send nothing about their progress, and the server treats
  `position` as **opaque** (`docs/protocol.md`). The server cannot tell a
  page move from another position update. The reader already sends
  same-page updates: verse repeat counts ride on the position (ADR 0032),
  and #184 (leader-synced notes) may add more. "Reset on every
  `position.update`" would wipe the flags on every repeat-count tap.
- The server can run several instances on one Redis (ADRs 0011, 0012).
  Members of one group can be attached to different instances; every
  group change is one locked unit of work on the group (lease, read once,
  commit once, effects after the commit). Any per-instance-only state
  would need its own cross-instance aggregation.
- In Redis mode all group state already lives in Redis under the group's
  TTL (record, roster with names, participant IDs). The operator guide
  tells operators to run Redis with no RDB/AOF persistence and on tmpfs.
- Protocol changes follow `docs/versioning.md`: additions a peer may ignore
  are a minor release, with no `PROTOCOL_VERSION` change.

Three things are decided here: (A) where the flags live, (B) how the
server knows a page moved, (C) the wire contract and its limits.

## Options

### A. Where the flags live

1. **On the group record**, as `finished: { enabled, round, pids }`
   (group-scoped participant IDs of members whose flag is set). Changed
   only inside the existing locked group task, like every other group
   field. In memory mode: process memory. In Redis mode: `enabled` in the
   group document, `round` and `pids` in the small position key (so a press
   rewrites only that key), both under the group's TTL and deleted with the
   group.
   Pros: one source of truth for every instance; the reset on a page move
   and a press are serialized by the group lock, so the race rule is exact;
   handoff, leader resume and restart with Redis just work; reuses the unit
   of work, the commit ordering and the remote-effect delivery as they are.
   Cons: in Redis mode, a member's flag sits in Redis memory (next to the
   roster that already holds that participant ID); each press is one
   locked group task (lease and commit in Redis mode).
2. **Per-instance process memory, keyed by the member's session**, with
   each instance publishing partial counts to the leader's instance, which
   sums them.
   Pros: flags never leave the process that holds the member's socket.
   Cons: a new aggregation protocol over pub/sub; the reset on a page move
   is no longer atomic with presses on other instances (stale counts,
   carried-over presses); an instance that dies leaves a wrong partial
   count until some timeout; handoff and leader resume must rebuild the
   sum. Much more code and new failure modes, for a value that is already
   comparable to what Redis holds.
3. **Only a counter on the record** (no per-member set).
   Pros: smallest state.
   Cons: cannot make a press idempotent, cannot clear one member's flag on
   disconnect, so counts drift. Rejected.

### B. How the server knows the page moved

1. **Reset on every `position.update`.** Simple, but wipes the flags on
   every same-page update (repeat counts, later notes). Rejected.
2. **The server reads the page out of the position.** Breaks the opaque
   position contract for every other app. Rejected.
3. **The leader says when to keep the flags.** `position.update` gets an
   optional `keepFinished: true` for an update on the same page. Without it
   (every leader client today) every accepted update resets, which is right
   for apps where each update is a page move. Each reset raises a `round`
   counter; members send the round they pressed on, and a press for an old
   round changes nothing.

### C. Delivery to the leader

1. **Every change immediately.** Up to members x presses per second to the
   leader. Rejected (spec: bounded).
2. **Leading edge now, then at most one trailing update per 250 ms per
   group (per instance)**, the trailing one read again under the group lock
   so it is always the current value; nothing sent when the numbers did not
   change in that task.

## Decision

**A1 + B3 + C2.**

- The flags live on the group record (A1). In Redis mode they are in Redis
  memory under the group's TTL, beside the roster, never in a log; they are
  removed when the member detaches, when the page moves, when the feature
  is switched off, and with the group. "In memory only" holds for the
  memory store and for Redis run as the operator guide says (no RDB/AOF,
  tmpfs). This is the one place where the Gate 1 wording "in-memory flag
  per connection" is read as "in the group's ephemeral store"; Option A2
  is the alternative if the user wants flags never to reach Redis.
- The leader marks same-page updates with `keepFinished: true` (B3); the
  server bumps `round` and clears the set on every other accepted update.
- Count updates to the leader are coalesced to at most one per 250 ms per
  group per instance, leading edge immediate (C2).

Wire contract (all additions; no `PROTOCOL_VERSION` change; a minor
release of the fixed group):

| Direction        | Message / field                             | Shape                                                                            |
| ---------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| member -> server | `finished.set` (new)                        | `finished: boolean`, `round: integer >= 0`; reply `finished.ack`                 |
| leader -> server | `finished.enable`, `finished.disable` (new) | no fields; reply `finished.changed`                                              |
| leader -> server | `position.update`                           | new optional `keepFinished: boolean`                                             |
| leader -> server | `group.resume` (leader recovery)            | new optional `finishedEnabled: boolean`                                          |
| server -> member | `finished.ack` (new)                        | `groupId`, `finished`, `round` (the server's values after the request)           |
| server -> all    | `finished.changed` (new)                    | `groupId`, `enabled`, `round`: reply to the leader, event to every member        |
| server -> leader | `finished.count` (new)                      | `groupId`, `finished`, `total` (connected members, leader excluded)              |
| server -> member | `group.joined`                              | new optional `finished: { enabled, round }` (absent: server without the feature) |
| server -> member | `position.updated`                          | new optional `finishedRound`                                                     |
| server -> leader | `state` (`LeaderState`)                     | new optional `finishedEnabled`                                                   |

Limits (server constants, not env): `finished.set` 10 per connection per
10 s sliding window (`RATE_LIMITED`, `details.retryAfterMs`), and 20 per
group per second per instance (same reply, checked after the
per-connection limit and before the group lock; Gate 2, see below);
`finished.enable`/`disable` 10 per group per minute (like `group.lock`);
`finished.count` at most one per 250 ms per group per instance.

Errors (no new codes): the leader sending `finished.set` gets
`NOT_ALLOWED`; a connection not in a group (or parked, or waiting for
approval) gets `NOT_IN_GROUP`; a member sending `finished.enable`/`disable`
gets `NOT_LEADER`. While the feature is off, `finished.set` is answered
with a plain `finished.ack` (`finished: false`) and changes nothing: no
error, no count, so a request never hangs.

## Gate 2 decisions (2026-12-08)

- **A1 accepted.** The user confirms that "in memory" includes the
  group's ephemeral Redis store when Redis is the group store. The
  operator guide's "what Redis holds" list names the finished flags
  (security review F3).
- **Per-group press cap added** (security review F1). On top of the
  per-connection limit, `finished.set` is capped at 20 per group per
  second per instance, checked before the group lock, answering
  `RATE_LIMITED` with only `details.retryAfterMs`; the member's button
  reverts. This **amends Gate 1 decision 3** ("only the per-connection
  rate limit bounds a member"): a real group pressing once per page never
  reaches it, but scripted connections can no longer queue enough locked
  tasks to delay the leader's page turns.
- **The count is always shown** (security review F2): no hiding below two
  members (it stays hidden at 0, per the design). The count is anonymous
  but not unlinkable in small groups; `docs/protocol.md` and the operator
  guide say so.

## Consequences

- Easier: the count is exact across instances, handoff, leader resume and
  restarts with Redis; the press/page-move race has one rule (a press
  applies to the round it names, or not at all).
- Harder: the leader client must mark same-page updates. The client's
  position throttle must merge `keepFinished` with AND when it coalesces
  (a pending page move is never turned into a keep). The reader passes
  `keepFinished: true` only for an update on the group's current page.
  Third-party leaders that never send it reset the flags on every update,
  which is the right default for them.
- Each press is one locked group task. In Redis mode that is a lease and a
  write of the position key; the per-connection limit bounds it.
- Rolling upgrades with several instances are not supported today (all
  instances stop to upgrade, 1.0.0 notes); an old instance would drop the
  new fields, which only resets the flags and turns the feature back on.
- No log line, metric label or error detail carries a flag, a count or a
  participant ID for this feature.
- `docs/protocol.md`, the operator guide (rate limits, what Redis holds),
  the client and React READMEs and `docs/conventions.md` are updated; a
  changeset (minor) covers the four packages; the reader changelog gets an
  Unreleased entry.
