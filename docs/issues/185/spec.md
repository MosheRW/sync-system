# Spec: finished button (#185)

Issue: https://github.com/MosheRW/sync-system/issues/185

## Problem / motivation
A leader reading aloud has no way to know whether members have finished the
current page, so they either wait too long or move on too early. Members
have no way to signal "I'm done" without speaking. Today only the leader
sends `position.update`; members send nothing about their progress, and the
server treats `position` as opaque (`docs/protocol.md`). The project is
privacy-by-design (store little), so the signal must be anonymous and
ephemeral.

## User decisions (settled, from the issue comment)
1. The leader sees an anonymous count (e.g. `7/12 finished`) beside the page controls; no names.
2. One press per member per page; pressing again takes it back.
3. Counts reset whenever the leader moves to another page; returning to a page starts from 0.
4. Members see only their own button state, not the count.
5. On by default; the leader can switch it off for the group.
6. Needs a protocol change: a new member-to-server message; the server keeps one flag per connection and sends only the total to the leader; one state change per member per page plus a rate limit. ADR and security review at Gate 2.

## User stories
- As a member, I want to press "finished" when I reach the end of the page, so that the leader knows without me speaking.
- As a member, I want to take my "finished" back, so that I can correct a mistaken press.
- As a leader, I want to see how many members have finished the current page, so that I can decide when to turn the page.
- As a leader, I want to switch the feature off for my group, so that members are not pressured or distracted.
- As a member, I want my press to stay anonymous, so that the leader and others cannot tell who is slower.

## Acceptance criteria
Member button
- [ ] A member in a group with the feature on sees a "finished" button for the current page, in an unpressed state.
- [ ] Pressing it sets the member's own state to finished (visible on the button); pressing again returns it to unpressed.
- [ ] The member never sees the count or any other member's state.
- [ ] The leader's own view has no "finished" button (leader is not counted as a member; see open question 1).

Leader count
- [ ] The leader sees `<finished>/<total> finished` beside the page controls and it updates live when members press or unpress.
- [ ] The denominator is the number of currently connected members (see open question 1 on the leader).
- [ ] The leader receives only the numbers (finished, total): no names, participant ids or per-member data, in the message, the UI or logs.

Reset on page change
- [ ] When the leader sends a new position, every member's finished flag clears, the members' buttons return to unpressed, and the leader's count shows `0/<total>`.
- [ ] Returning to a previously visited page also starts from 0.
- [ ] A press that races with a page change is applied to the page the server currently holds, never carried over (exact rule to be set by the architect).

Disconnect / reconnect
- [ ] When a member disconnects, their flag is removed and the count and denominator update for the leader.
- [ ] When a member reconnects or resumes, their button state matches the server's flag (unpressed unless the server still holds it; see open question 2).
- [ ] When the leader reconnects or resumes, they get the current count without any member having to press again.
- [ ] A late joiner starts unpressed and is included in the denominator.

Leader on/off switch
- [ ] New groups have the feature on by default.
- [ ] The leader can switch it off and on again from the leader UI.
- [ ] When off: members see no button (or none that sends anything), the leader sees no count, and the server ignores or rejects the member message.
- [ ] Switching it off clears all flags; switching it on starts from 0.
- [ ] Members are told when the setting changes, so their UI updates without reload.
- [ ] The setting survives leader hand-off and leader resume in the same way as other group settings (architect to confirm).

Privacy
- [ ] The server stores one boolean per connection in memory only; nothing is written to disk or database, and nothing is kept after the group ends or the connection closes.
- [ ] The server sends the leader only the total finished count and the connected-member total.
- [ ] Flags and counts do not appear in logs, metrics labels or error details.

Abuse limits
- [ ] A member can change their state at most once per page (press, plus the take-back allowed by decision 2); further changes on the same page are rejected with a documented error.
- [ ] A per-connection rate limit applies; over the limit returns `RATE_LIMITED` with `details.retryAfterMs`.
- [ ] A message from the leader, from a non-member, or from a connection not in a group is rejected with a documented error.
- [ ] Count updates sent to the leader are bounded (coalesced or rate-limited) so a large group cannot flood the leader.

Protocol and docs
- [ ] `docs/protocol.md` documents the new messages, errors and the group setting; the protocol package version and changelog are updated per `docs/versioning.md`.
- [ ] An ADR records the protocol change and the privacy trade-off; a security plan review runs before Gate 2 approval.
- [ ] Server tests cover toggle, reset, disconnect, resume, off-switch, rate limit and role checks; reader UI tests cover button states and the leader count.

## Out of scope
- Names or any per-member breakdown for the leader; showing the count to members.
- Persisting finished state or history across pages, sessions or restarts; analytics.
- Auto-advancing the page when everyone has finished.
- Reader display, content schema and notes work (#183, #186, #184).

## Open questions
1. Does the leader count in the denominator? Assumed no (members only, so a solo leader sees `0/0`); confirm. Also how to show `0/0`.
2. Reconnect: does a member's flag survive a brief disconnect and resume on the same page, or is it cleared? Assumed: cleared on disconnect, so a resumed member starts unpressed.
3. Does "one state change per member per page" mean press plus one take-back, or press and unlimited toggling under the rate limit? The decision text says "one press... pressing again takes it back"; assumed press plus take-back, with further changes rejected.
4. Exact rate limit values and the leader-update coalescing interval (architect, as server configuration).
5. When the feature is switched off, should the message be rejected with an error or silently ignored? Assumed rejected with a documented error.
6. Is the on/off setting a group-creation option, a live toggle, or both? Assumed a live toggle, with the default on at creation.
7. Does the setting persist across leader hand-off (auto or frozen) and leader resume? Assumed yes.
