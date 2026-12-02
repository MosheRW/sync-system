# 0030. Release a timer claim whose reply was lost

- Status: Accepted (Gate 1/2, 2026-12-02: user chose the recommended option 5)
- Date: 2026-12-02
- Issue: #151
- Amends: [0013](0013-persistent-group-timers.md) (adds a mechanism; poll
  interval, lease and claim stay as decided there)

## Context

ADR 0013 claims a due timer with a Lua script (`CLAIM_DUE`) that moves its
score in the `due` set to `now + TIMER_LEASE_MS` (30 s). If the claimer
never fires it, the timer is seen as due again only when the lease runs
out. ADR 0013 accepted that for a claimer that **crashes**.

A claimer that is alive takes the same path when the script runs in Redis
but its reply misses `REDIS_COMMAND_TIMEOUT_MS` (2 s by default). The link
then drops the connection (`connect.ts` `command()` / `replace()`, security
C4), so the late reply is never delivered: the claimer fires nothing, logs
`timer_poll_failed`, and the timers it leased wait 30 s. Every timer kind is
affected; a grace handoff is the most visible (members wait without a
leader).

Measured on 2026-12-02 (details in `docs/issues/151/architecture.md`,
"Evidence"): an event-loop stall of the instance longer than the command
timeout, right after the claim was written, reproduces it every time
(9/9): the script ran (score = lease end), the reply was dropped, the link
was back about 30 ms after the stall ended, and the timer fired at
deadline + 30 000 ms. A simulated release after the reconnect made it fire
at the next poll, once (6/6). A Redis that is busy (not the instance) did
not leave a lease behind in this setup (the queued command of the dropped
connection did not run); that depends on the platform, so it is not relied
on.

Constraints: each timer fires once across instances (AC19); a timer still
fires when its instance is gone; past-due timers fire at startup (AC12);
nothing is stored that outlives the group (AC24); mixed versions during a
rolling upgrade keep working.

## Options

1. **Keep and document (spec option b).** ADR 0013 and the operator guide
   state the bound: a timer can fire up to the 30 s lease (+1 s poll) late
   after a Redis reply missed the command timeout.
   Pros: no code change. Cons: a 2-4 s stall (GC pause, CPU saturation,
   slow Redis) costs every timer claimed in that poll (up to 64, across
   groups) 30 s; for the grace that is a leaderless group for 30 s more.
2. **Shorter lease.** Cons: the lease must outlast the slowest legitimate
   handler run (group lock wait 5 s, commit up to the 2 s command timeout,
   lease renewals up to the 30 s hold cap), or a slow handler is fired a
   second time; and it only shrinks the window, it does not close it.
3. **Re-check sooner without releasing.** Not possible: a leased timer is
   invisible to every claimer (its score is in the future) until someone
   changes the score.
4. **Release by score only.** After its link is back, the claimer moves
   every member whose score equals its lease end back to the timer's stored
   due time. Cons: another instance that claimed in the same millisecond
   has the same lease end; its timers, still running, would be released and
   fired a second time (the handlers absorb it, but that is a double
   firing, which AC19 rules out).
5. **Release with an ownership token (recommended).** Each `CLAIM_DUE` call
   gets a random token and writes it next to each timer it leases (field
   `claim:<kind>` in the group's timer hash, which already exists and is
   deleted with the group). When the claim script fails (any error, so the
   reply is unknown), the claimer remembers `{token, leaseEnd}`. At its next
   poll with the link connected (the reconnect already triggers one,
   `redis-storage.ts` `onRecovered`), a new script `RELEASE_CLAIM` moves
   every member that still has score `leaseEnd` **and** token `token` back to
   the due time stored in its hash (`at`), then the normal claim runs.
   Pros: closes the window down to "this instance's link is back + one
   poll"; only this claim's leases are touched, so nothing runs twice; no
   new key (nothing outlives the group). Cons: one more field write per
   claimed timer, one new short Lua script, the consume/clear steps also
   delete the token field.

## Decision

**Option 5**, lease 30 s and poll 1 s unchanged.

Why it is exactly once: the dropped connection can never deliver the lost
reply, so the claimer has fired none of those timers; the token guarantees
the release touches only them; restoring the stored `at` returns each one to
its state before the claim (a re-armed timer keeps its new time, a cleared
one is gone and is skipped). One claimer then claims it atomically, as
before.

Details from the security plan review (`docs/issues/151/security.md`,
RC1-RC11), part of this decision:

- Only a failed `CLAIM_DUE` call itself is remembered; nothing after a
  received reply is.
- If the release fails because the link is down, it is retried at the next
  poll (it is idempotent). Any other release error drops the entry (that
  claim falls back to the ADR 0013 lease) and the poll claims as usual, so
  one bad value never stops this instance's timers. Once `leaseEnd` has
  passed the entry is dropped without a call: ADR 0013's lease expiry takes
  over, as today.
- `RELEASE_CLAIM` restores only a valid stored `at` (an integer between 0
  and 2^53) and never raises on invalid data; it looks at a bounded number
  of members.
- `CLAIM_DUE` writes the token before the lease, and an arm deletes a
  stale token of its kind.

## Consequences

- Late-fire bound after a lost claim reply: the deadline plus the poll lag
  (up to 1 s), plus the stall or `REDIS_COMMAND_TIMEOUT_MS`, plus the time
  until this instance's Redis link answers again, plus one poll; never more
  than ADR 0013's lease bound (30 s + 1 s). Measured: about 30 ms after an
  event-loop stall ends.
- A crash after the claim, a handler failure, an invalid claim reply and an
  instance whose link stays down still wait for the lease (ADR 0013).
- The group timer hash may hold a `claim:<kind>` field (a random token, no
  user data) while the timer is leased; the consume and clear steps delete
  it, and it is deleted with the hash. Older instances ignore the field.
- Operator guide: the outage section states the bound.
- ADR 0013 gets an "Amended by 0030" line when this is accepted; its
  decision text is not edited.
