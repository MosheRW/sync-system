# Spec: #124 feat(reader): repeat counter for verses recited several times

Issue: https://github.com/MosheRW/sync-system/issues/124
Stacked on #123 (PR #130, branch `feat/123-verse-display`); merge bottom-up (#123, #124, #125).

## Problem / motivation

Some verses are recited several times (for example a refrain said seven times). Readers lose count. The reader should let the group see and tap a counter such as `0/7` beside a verse that the content marks as recited N times, and all members should see the same count, the way they see the same page.

Today the group position is the opaque object `{v:1,pageIndex}`. Only the leader can send it (`position.update` is leader-only); the server never reads it (`docs/protocol.md`). The reader accepts only that exact shape (`apps/reader/src/group/position.ts`). So the count is new shared state carried through the existing position channel. This spec states behaviour only. The shape of the content field and of the payload is the architect's decision (an ADR at Gate 2).

## User stories

- As a content author, I want to mark a verse as recited N times, so that readers see a counter for it.
- As a reader (solo), I want to tap the counter to count my recitations, so that I do not lose count.
- As a group member, I want to see the leader's count live, so that the whole group stays together on the repetition.
- As a late joiner or a reconnecting member, I want to see the current count at once, so that I can join mid-way.

## Acceptance criteria

Content
- [ ] AC1: A verse can carry an optional repeat count N (integer, 2 up to a documented maximum, fixed per schema version). A verse without it shows no counter. Validation stays strict (ADR 0004 C1): a non-integer, an out-of-range value and unknown fields are refused with the existing typed errors; v1 files cannot use it.
- [ ] AC2: The fingerprint changes when N changes and is deterministic (key order and whitespace do not matter). Fingerprints of v1 files and of #123 samples that do not use N are unchanged. Tests cover it.

Counter display and solo use
- [ ] AC3: A verse with repeat N shows a badge `c/N` (initially `0/N`) with a tap target of at least 44 px, visible in light and dark themes, using design tokens only (ADR 0002), correct in both text directions.
- [ ] AC4: Tapping the badge (or pressing Enter or Space on it) raises c by 1. Behaviour at N follows the Gate 1 decision on Q2. The count is never below 0 or above N.
- [ ] AC5: Without a group, the count is local, is not persisted across reload, and the reset control (AC6) clears it.
- [ ] AC6: A visible, keyboard-accessible reset control sets a verse's count back to 0 (who may use it in a group: Q1).
- [ ] AC7: Navigating to another page and back keeps the counts of the current session (solo and group).

Group sync
- [ ] AC8: In a group, the count of each counted verse is shared: when the allowed taker (Q1) taps, every connected member sees the same `c/N` without a page turn, with the same latency as a page change.
- [ ] AC9: A member who joins late or reconnects sees the current counts at the same moment it gets the current page. No stale count is shown after a rejoin.
- [ ] AC10: Counts are keyed to the book (content id and fingerprint, as the position already is) and to the verse. A count received for a verse that does not exist or has no N, with c above N, or malformed, is ignored without error, page move or prompt (same rule as `decodePosition`).
- [ ] AC11: The payload stays within the app's `maxMessageBytes` for the largest allowed book; the number of counted verses is bounded and documented. A position from an older reader (no counts) still moves the page, or the version rule is explicitly documented (Q5).
- [ ] AC12: No change to the server or to `packages/protocol` unless the architect's ADR says otherwise (Q1). If the architect needs one, the plan goes back to Gate 2 first.
- [ ] AC13: Private preview (#25): a member who is previewing does not change or send counts; a preview move does not touch counts.
- [ ] AC14: If the leader changes (handoff, take back), the counts survive and the new leader continues from them.

Offline and conflict
- [ ] AC15: While the connection is down, the badge shows the last known count with the existing connection-state indication; behaviour of taps that cannot be delivered follows the Gate 1 decision on Q4 and is covered by a test.
- [ ] AC16: Two taps at nearly the same moment never give a count above N and never make the count go backwards (rule per Q1 and Q4).

Accessibility, content, quality
- [ ] AC17: The badge is a real button with an accessible name such as "Repeat counter, 3 of 7. Tap to count." Each change is announced politely (existing live announcer) and reaching N is announced. Changes from another member are announced at most once per second. No information is conveyed by colour alone.
- [ ] AC18: Interface strings exist in en and he (ADR 0003).
- [ ] AC19: At least one bundled sample uses N on a verse, with public-domain Psalms text only (for example the Psalm 136 refrain). No other source text, and nothing from any external text service.
- [ ] AC20: Unit tests (validation, fingerprint, payload encode and decode, limits), component tests (tap, keyboard, reset, behaviour at N) and at least one e2e test with two members (leader taps, member sees it; late joiner sees it) pass in CI. Existing checks stay green.
- [ ] AC21: Docs updated: reader README (field, limit, example), `docs/protocol.md` or the reader's contract note for the payload, an ADR if the architect needs one (accepted at Gate 2), reader `CHANGELOG.md` entry.
- [ ] AC22: A security plan review runs (new untrusted state from the group): decoded counts are bounded, own-key checked, never used as an object key and never rendered as HTML.

## Out of scope

- Server-side counting, any new server message type, or storage beyond the group's existing position handling (unless Q1 is decided otherwise).
- Counters for pages or the whole book, and "sections" if the #123 schema has no such unit (Q3).
- Per-person private counters inside a group, and history or statistics of counts.
- Sound, vibration or animation beyond a normal state change.
- Authoring aid (#125) and any external text source.
- A reader release or version bump.

## Decisions (Gate 1: approved by the user 2026-12-03, all recommendations)

All nine questions below are resolved: every PM recommendation was accepted.
Orchestrator contract decision (so #125 can align): the content field is an
optional verse attribute named `repeat` (integer 2 to 1000) in schema v2.
Each question keeps its recommendation text as the decision.

Q1. Who may tap in a group?
Decision (accepted): leader only (and the vice-leader only if the group already gives it leader powers). Reason: `position.update` is leader-only and opaque to the server, so counts can ride on the position payload with no server or protocol change (AC12). Members' badges are read-only in a group. The alternative (any member taps) needs a new server message and a change to `packages/protocol`: much bigger and riskier. Defer it to a follow-up issue.

Q2. What happens at N?
Decision (accepted): stop at N and show a "done" state (`7/7`, announced); further taps do nothing. Reset (by the Q1 holder) returns it to 0. Reason: with no wrap, a stray tap cannot silently undo a finished count.

Q3. Per verse or per section?
Decision (accepted): per verse only. The #123 schema on the branch has verses, pages and blocks and no section unit; a repeated section can be done by marking each verse. Confirmed: "sections" in the issue text need not exist.

Q4. Offline and conflicts?
Decision (accepted): the leader's counts are the single truth. A leader tap while offline updates the leader's screen at once, and the latest counts are sent when the connection returns (last write wins, as the position is resent). Members are read-only, so there are no concurrent writers and AC16 holds by construction.

Q5. Compatibility of the position payload with older readers?
Decision (accepted): the architect chooses and documents one rule. Today `decodePosition` rejects any extra key and any `v` other than 1, so a naive addition would stop old members from following pages. Preferred: new readers accept both shapes and the payload change does not break page following for old readers if that is possible; otherwise a clear "needs update" is acceptable because members of a group normally run the same reader image.

Q6. Persistence across reconnect, late join and leader change?
Decision (accepted): counts live with the group's position (the server already keeps it as an opaque value), so a late joiner or reconnecting member receives them with the position and a new leader continues from them (AC9, AC14). They are not stored on the device and are gone when the group ends.

Q7. Accessibility announcements?
Decision (accepted): as in AC17: announce each change politely to the person who tapped, remote changes at most once per second, and completion at N.

Q8. Maximum N?
Decision (accepted): 2 to 1000 (covers 7, 18, 100), fixed per schema version and documented; the architect may tighten it for payload size.

Q9. Extend schema v2 or add v3?
Decision (accepted): extend v2 with one optional field, because v2 is not released yet (#123 is unmerged), so no extra version is needed. If #123 ships first, the architect uses v3 instead.
