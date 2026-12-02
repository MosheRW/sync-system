# Spec: #151 timer may fire up to 30 s late after a timed-out claim

Issue: https://github.com/ (issue #151, see `gh issue view 151`)
Priority: low. Product code: `apps/sync-server/src/storage/redis/timers.ts`.
Revisits ADR 0013 (`docs/decisions/0013-persistent-group-timers.md`).
Follow-up from #110.

## Problem
With the Redis backend, due timers are claimed by the `CLAIM_DUE` Lua script
(`claimDue()` in `apps/sync-server/src/storage/redis/timers.ts`), which moves the
timer's score in the `due` sorted set to `now + TIMER_LEASE_MS` (30 s,
`src/limits/constants.ts`) and returns it to the claimer.

If the script runs in Redis but its reply misses the 2 s production command
timeout, the claimer gets an error, logs `timer_poll_failed` and fires nothing.
The timer stays leased, so no instance (including this one) sees it as due until
the lease runs out: it fires up to ~30 s late. ADR 0013 accepted this for a
claimer that crashes after the claim; a timed-out reply takes the same path
although the claimer is alive and could release or retry sooner.

Not a correctness bug: nothing is lost, duplicated or exposed. It is a latency
trade-off. Applies to every timer kind (max session, frozen end, keep-alive
prompt/deadline, grace, door-pause end); the grace handoff is the most visible
(members wait without a leader). Only reachable when one Redis reply exceeds the
2 s command timeout.

Evidence: `docs/issues/110/architecture.md` on branch
`test/110-redis-load-flakes`, "Revision 1" and "Side finding".

## User stories
- As a group member, I want a leader handoff (and other timed transitions) to
  happen close to their deadline even after a slow Redis reply, so that the group
  is not left without a leader for half a minute.
- As an operator, I want the timer latency bound under Redis slowness to be known
  and documented, so that I can reason about incidents.

## Acceptance criteria
- [ ] A decision is made and recorded, with evidence (code reading and/or a
      measured reproduction), between (a) shortening the late-fire window after a
      timed-out claim (release or re-check sooner, shorter lease, or another
      mechanism) and (b) keeping the behaviour and documenting it.
- [ ] If (a): a test proves the new bound: after a claim whose reply misses the
      command timeout, the timer fires within the stated bound and still exactly
      once (no double firing across instances).
- [ ] If (a): existing guarantees still hold (exactly once across instances, fires
      after the arming instance is gone, past-due timers handled at startup); the
      existing timer tests pass unchanged.
- [ ] ADR 0013 is updated with the late-fire bound and the trade-off, or a new ADR
      (next free number 0030; 0027/0028 reserved for #123) supersedes the relevant
      part if the design changes.
- [ ] If (b): the documented bound (up to the 30 s lease after a timed-out claim)
      appears in ADR 0013 and in operator-facing docs where Redis timeouts are
      described, if any.
- [ ] lint, typecheck, test and build pass.

## Out of scope
- Changing the 2 s production Redis command timeout.
- Test-timing flakiness under load (#110, #150).
- The in-memory backend (uses `setTimeout`, no lease).

## Open questions
1. What late-fire bound is acceptable per timer kind (grace handoff likely the
   strictest)?
2. Is a shorter lease acceptable, given it must stay longer than the slowest
   legitimate handler run under the group lock?
3. Should a timed-out claim be released immediately by the claimer (risking a
   double firing if the reply was only slow and a handler still runs elsewhere),
   or only re-checked sooner?
4. Which option: (a) shorten the late-fire window, or (b) keep and document?
   (Architect to recommend; user decides.)

## Notes for the architect
- The path is fast for now; switch to full if the change alters behaviour or
  contracts (then the spec goes to the user at a combined Gate 1/2).
- Not security-sensitive per #110; the architect decides.
