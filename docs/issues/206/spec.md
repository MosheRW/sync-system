# Spec: #206 test(reader): pin the reconnect glow and announcement for leader note changes

Issue: https://github.com/MosheRW/sync-system/issues/206

## Problem
In #184 (PR #192) the user decided (2026-12-10) that a note the leader changed while a member was away glows and is announced after the member reconnects. Nothing pins this. The existing D3 unit test follows while the member is still `rejoining`, where feedback is off. `docs/issues/184/design.md` F6.1 still says reconnect is silent. A regression would make reconnect silent and no test would fail.

Source: `docs/issues/184/triage.md`, "Review round 2" (findings Q4, Q5, follow-up group A).

## Acceptance criteria
- [ ] A unit test (`group-notes.test.tsx`) resumes a member the way `apps/reader` `client.ts` does on reconnect: status `active` and the new position (with changed open notes) in one update. It asserts the note glow and exactly one live-region announcement.
- [ ] A late join (first position after joining) stays silent: no glow, no announcement. A test pins this.
- [ ] `docs/issues/184/design.md` F6.1 records the reconnect decision (user chose "Glow + announce") instead of "silent".

## Out of scope
- Product behaviour changes. If the test shows the behaviour is wrong, that is a finding for the architect/engineer, not this spec.

## Open questions
None.

Follow-up of #184 / PR #192. Priority: later.
