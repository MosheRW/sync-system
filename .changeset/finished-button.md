---
'@mosherw/sync-system-protocol': minor
'@mosherw/sync-system-server': minor
'@mosherw/sync-system-client': minor
'@mosherw/sync-system-react': minor
---

**Finished button (#185,
[ADR 0039](../docs/decisions/0039-finished-flags-on-the-group.md)):**
members tell the leader they have finished the current page; the leader
sees only two numbers, `finished` of `total`, never who.

- Protocol: `finished.set` (member), `finished.enable` / `finished.disable`
  (leader), `finished.ack`, `finished.changed` and `finished.count`;
  optional `keepFinished` on `position.update`, `finishedEnabled` on
  `group.resume` and `LeaderState`, `finished` on `group.joined` and
  `finishedRound` on `position.updated`.
- Server: flags live on the group record (in Redis, in the position key,
  with the group's TTL) and reset on every page move; same-page updates
  with `keepFinished: true` keep them. Presses are limited to 10 per 10 s
  per connection and 20 per second per group per instance; the switch to
  10 per minute per group; the leader's count is sent at most every
  250 ms. Older servers and clients ignore the new fields.
- Client: `GroupState.finished`, `setFinished()`, `setFinishedEnabled()`,
  the `finishedEnabledChanged` event and `updatePosition(position,
{ keepFinished })`.
- React: `useFinished()`; `usePosition().updatePosition` passes the
  options through.
