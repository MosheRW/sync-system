# 0032. Verse repeat counts: the `repeat` field and group position v2

- Status: Accepted
- Date: 2026-12-03
- Issue: #124

## Context

#124 adds a repeat counter (`c/N`) to verses that the content marks as
recited N times. The count is shared in a group: the leader taps, every
member sees the same count, and a late joiner gets it with the page.

Fixed inputs (Gate 1, orchestrator contract that #125 depends on):

- The content field is an optional verse attribute `repeat`, an integer
  from 2 to 1000, added to content schema v2 (ADR 0028). Schema v2 is not
  released yet (#123, PR #130, is unmerged), so no v3 is needed.
- Only the leader taps (Q1). The counts travel on the existing leader
  position, which the sync server stores and relays without reading it
  (`docs/protocol.md`: opaque, size checked against the app's
  `maxMessageBytes`, depth checked). No server or `packages/protocol`
  change.
- The leader's counts are the only truth; a leader's offline taps are sent
  when the connection returns, last write wins (Q4).

What stays open, and is decided here:

1. The wire shape of the counts and the stable identity of a counted verse.
2. The compatibility rule (Q5). Today's reader accepts exactly
   `{ "v": 1, "pageIndex": n }`: any other `v` or any extra key is ignored,
   with no page move. Any position that carries counts is therefore ignored
   by a reader without #124, so some rule must say when a leader sends what.
3. The bound on the number of counted verses, so the payload stays within
   `maxMessageBytes` for the largest allowed book (AC11).

Who could be affected by a compatibility break:

- Reader 1.0.0 (released 2026-11-30) refuses schema v2 files and v2 leader
  metadata (`unsupported-schema`, ADR 0028): a 1.0.0 member is blocked by
  the content check before it ever follows a v2 book.
- A build with #123 but without #124 refuses a file that uses `repeat`
  (strict schema: unknown field). It can only meet a counted book as a
  member that holds a _different version_ of the same content ID and chose
  "Follow anyway" (`different-version` warns, it doesn't block).

## Options

### A. Identity and shape

1. **Dense array by counted-verse ordinal.** `counts[k]` is the count of
   the k-th verse that has `repeat`, in document order (pages in order,
   blocks in order), over the whole validated file, whatever flags hide on
   a device. Length = the book's number of counted verses.
   Pros: small and bounded (at most 5 bytes per entry), no object keys
   from the wire, a length mismatch detects most version mismatches.
   Cons: an ordinal is only meaningful for the same book (fingerprint);
   inserting a counted verse in a new version shifts the ordinals.
2. **Sparse pairs `[[k, c], ...]` of non-zero counts.** Smaller for the
   usual one or two active counters, but the worst case is about twice
   the dense size and needs duplicate-key checks.
3. **Keyed by `pageIndex:blockIndex` strings.** Readable, but object keys
   come from untrusted input (prototype keys, key-count limits) and the
   worst case is about 4 times larger.
4. **An author-given verse ID in the file.** Stable across versions, but
   it's a new required authoring concept that the orchestrator contract
   (`repeat` only) doesn't include, and #125 would have to generate it.

### B. Compatibility (Q5)

1. **Keyed by the book.** A book with no `repeat` verse sends exactly
   today's v1 position (byte for byte). A book with at least one `repeat`
   verse always sends v2. New readers accept v1 and v2.
   Pros: nothing changes for every existing book and every existing
   reader; a v2 position only ever goes to readers that are showing a
   counted book, and every reader that can open that book understands v2.
   The behaviour never changes in the middle of a session.
   Cons: the one remaining case (a #123-only build following a different
   version of the same book with "Follow anyway") stops following pages.
2. **Keyed by the value.** v1 while every count is 0, v2 once any count is
   above 0. Old readers in that one case follow until the first tap, then
   silently stop following: a mid-session change with no visible cause.
3. **Always v2 from a new reader.** Simplest, but breaks a new leader with
   an old member on every book, including v1 books: page following stops
   for all mixed-version groups.
4. **v1 with an extra `counts` key, no version bump.** Old readers ignore it
   (extra key) exactly as in 3, and it breaks the documented rule that a
   format change bumps `v`.

## Decision

Accepted at Gate 2 (2026-12-03): **A1 and B1**, as recommended.

Content (extends ADR 0028; v2 is unreleased, so no new schema version):

```ts
interface VerseBlock {
  // ...ADR 0028 fields...
  repeat?: number; // integer, 2-1000; verse blocks only
}
```

- `repeat` is allowed on `type: "verse"` only; on any other block type it is
  refused as an unknown field (as every other verse-only field). A v1 file
  can't use it (strict v1 schema unchanged).
- A non-integer, a value outside 2-1000, or a non-number is refused with
  the existing typed errors (`wrong-type`, `invalid-value`).
- At most **256** verses with `repeat` per file (`too-many`), fixed for
  version 2.
- The fingerprint algorithm is unchanged (ADR 0004), so it changes when
  `repeat` changes and is unchanged for files that don't use it.

Group position:

```
v1 (unchanged; books with no repeat verse):
  { "v": 1, "pageIndex": <int> }
v2 (books with at least one repeat verse):
  { "v": 2, "pageIndex": <int>, "counts": [<int>, ...] }
```

- `counts[k]` is the count of the k-th counted verse in document order over
  the whole validated file (hidden-by-flag verses keep their ordinal).
- Structure, checked first (anything else: the whole position is ignored,
  no move, as today): a plain object with exactly the own keys of its
  version; `v` is 1 or 2; `pageIndex` a safe integer inside the book;
  `counts` a real array (`Array.isArray`, no holes) of 1 to 256 entries,
  each an integer 0-1000.
- Against the loaded book, checked second: `counts.length` equals the
  book's counted-verse count and every `counts[k] <= N(k)`. If not, the
  page is still followed and the counts are ignored as a whole (the last
  good counts stay). Counts are never partly applied.
- A v1 position for a counted book moves the page and leaves the counts as
  they were.
- The largest v2 position is
  `{"v":2,"pageIndex":4999,"counts":[` + 256 x `1000` + 255 commas + `]}`
  = 1315 bytes, under the default `maxMessageBytes` (4096). The reader
  needs `maxMessageBytes` of at least 1400 for counted books; the README
  says so.

### Recorded at Gate 2 (2026-12-03)

- **A1** (dense array by counted-verse ordinal) and **B1** (the version is
  chosen by the book) were accepted as recommended. B2 was not chosen, so a
  reset that brings every count back to 0 is still sent as v2 and members
  always see it.
- **"Pending" on the leader's badge** means the counts are not yet handed to
  a connected sync client: the reader compares its counts with the group
  position the client holds. No `packages/client` change.
- **Exception to Gate 1 Q6 ("not stored on the device").** The reader
  itself stores no counts. The sync client already keeps the leader's
  latest position in the tab's `sessionStorage` as recovery data for a
  server restart (ADR 0009); with v2 that position includes the counts.
  It holds integers only (no names, no text), only on the leader's tab,
  and is removed with the group token (leave, end, expiry). This was
  accepted as a documented exception rather than a client-package change
  that would lose recovery of the counts after a restart without Redis.
- Payload size: the reader needs the app's `maxMessageBytes` to be at least
  1400 bytes for counted books; below that every position of a counted
  book is refused, and creating a group shows the existing payload-size
  error.

## Consequences

- No server, protocol or client-package change; the server keeps treating
  the position as opaque. The leader's position also stays the recovery
  data the sync client keeps per tab (ADR 0009), so counts survive a server
  restart without Redis along with the page.
- Every existing book, and every mixed-version group on such a book, behaves
  exactly as before (v1 bytes unchanged).
- A reader with #123 but without #124 that follows a different version of a
  counted book stops following pages. If #123 ships in a release without
  #124, this ADR is revisited (Q9: the field then moves to schema v3).
- Ordinals tie the counts to the exact book. A different version with the
  same number of counted verses can show a count on another verse; that
  user already accepted the "different version" warning.
- `decodePosition` gains a second version and a book-level check; the
  reader README, the integration guide and `docs/conventions.md` describe
  the v2 shape and the 256 cap.
