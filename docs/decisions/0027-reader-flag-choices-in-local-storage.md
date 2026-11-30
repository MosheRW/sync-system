# 0027. Where the reader keeps a reader's flag choices

- Status: Accepted
- Date: 2026-11-30
- Issue: #123

## Context

#123 AC15: a reader turns a book's flags (ADR 0026) on and off by hand, and
the choice is "remembered on this device only": a reload, a new tab, or
opening the book tomorrow shows the flag still on (design F2 step 5). Flags
are never shared with the group (AC19) and are off until turned on.

ADR 0009 (accepted) keeps group tokens, the group pointer and the reading
position in `sessionStorage`, per tab, so nothing about a group outlives the
tab. Flag choices are different data: not credentials, not group data, and
the spec asks them to outlive the tab.

What is stored is small (which declared flag IDs are on for a book), but it
can say something about the reader's observance ("first night" turned on in
a holiday book), so it should stay minimal and on the device.

## Options

1. **`localStorage`, one key per content ID, only the IDs that are on
   (recommended).** Key `reader:v1:flags:<contentId>`, value
   `{"v":1,"on":["first-night"]}`; the key is removed when no flag is on
   ("Hide all"). Read through a guarded wrapper like ADR 0009's (every call
   catches; blocked storage means "not saved"), validated with a strict
   schema on read (flag-ID pattern, at most 32 unique IDs), deleted when
   invalid, and filtered against the book's declared flags (unknown IDs are
   ignored, design F2 2b). Keyed by content ID, not fingerprint, so a
   corrected edition of the book keeps the reader's choices. Meets AC15
   fully.
2. `sessionStorage` (ADR 0009's store). Simpler, nothing outlives the tab.
   Fails AC15: a new tab or tomorrow shows every flag off again.
3. Memory only. Smallest exposure. Fails AC15 (lost on reload).
4. A URL parameter (`?flags=first-night`). Shareable, but flags would leak
   into copied links and group invitations, contradicting "this device only"
   (AC19) and the reader's "no state in URLs" habit (#24 R3).

## Decision

Accepted at Gate 2 (2026-11-30): **option 1**, as recommended. A `safeLocalStorage()` guard (same pattern as
`safeSessionStorage()`), a `FlagStore` in `src/flags/flag-store.ts` that is
the only module touching `localStorage` (tested by the boundaries test), and
a visible "can't be saved on this device" line in the sheet when storage is
missing or a write fails (design 7.2 `flagsNotSaved`). The sheet also shows
an always-visible line "Remembered on this device. Hide all clears it."
(en/he), so the persistence is visible where it happens (Gate 2, security
L6).

## Consequences

- Flag choices persist on the device after the tab is closed, until the
  reader turns them off or clears site data. The README says so (shared
  devices: "Hide all" removes the key).
- Nothing else moves to `localStorage`: tokens, pointer and position stay in
  `sessionStorage` (ADR 0009 unchanged).
- Two books with the same content ID from different sources share choices;
  harmless, as unknown IDs are ignored. A fetched (`?src`) file that claims a
  bundled book's content ID opens with that book's remembered flags on; it
  could show the content unconditionally anyway and nothing is read back or
  sent, so this is accepted (Gate 2, security L5). The key is built from the
  validated content ID only, never from the raw `?src` or `?book` value.
- Other open tabs pick a change up on their next load (no `storage` event
  listener in this issue).
- One key per book read; no key is written until a flag is turned on, so a
  book without flags never touches `localStorage`.
