# Security review (plan): #184 page notes (schema v3) and group position v3

Mode: plan. Reviewed: `docs/issues/184/spec.md`, `design.md`,
`architecture.md`, ADR 0038 (Proposed), ADRs 0036/0037 and
`docs/issues/183/security.md` (C1-C10), `docs/issues/186/security.md`
(E1-E10), `docs/issues/185/architecture.md` on
`origin/feat/185-finished-button` (ADR 0039 `keepFinished`), and the
current code: `src/group/position.ts` (two-step decoder, ADR 0032),
`src/group/deep-link.ts` (`#t=` ticket fragment, `hashchange`),
`packages/react/src/hooks/group.ts` (`updatePosition`),
`src/content/parse.ts`, `schema-v2.ts`.

**Verdict: PASS.** No critical, high or medium finding. Peer input stays
integers only (note indexes on the position), decoded by the existing
two-step, exact-keys pattern; no string from the wire is used as a key or
reaches the DOM. Content notes reuse the #186 parser and renderer; IDs
live only in `Map`s and never in DOM attributes. The `keepFinished` helper
gives a leader no capability it does not already have. Required controls
N1-N12 (section 4) become part of the plan; L1-L3 are low advisories.

## 1. Assets and trust boundaries

| Asset / boundary | Notes |
| --- | --- |
| Page `notes` in v3 files (bundled, host-mounted, `?src`) | Untrusted. Up to 20 per page, title 80 plain one line, text 2000 rich, IDs in the flag-ID shape. |
| Group position v3 (`{v,pageIndex,counts?,notes}`) | Written by the leader's client, relayed by the server **without validation** (opaque, size/depth checked only). Every member must treat it as hostile. |
| Member UI driven by the leader | Open/close state, glow, polite announcement, off-screen banner. Leader controls only booleans per note index; all text shown comes from the member's own copy of the book. |
| `keepFinished` on `position.update` (#185) | Server accepts it from the leader only; it decides whether members' "finished" flags survive the update. |
| Recovery position in `sessionStorage` (ADR 0009/0032 exception) | Now includes the open note indexes: integers only. |
| URL fragment | `#t=<ticket>` join links are read from the fragment and stripped (`deep-link.ts`); marker links use `href="#<useId-based id>"`. |

## 2. Threats (STRIDE, brief)

- **Tampering (peer position):** a malicious leader or relay-level client
  sends extra keys, prototype keys, huge or sparse `notes`, non-integers,
  `-0`, unsorted or out-of-range indexes, or a `notes` that does not fit
  the member's book, to crash the member, misindex an array, or partially
  apply state. Mitigated by step 1 structure checks with length before
  iteration and step 2 book-fit checks, ignore-as-a-whole (N1-N3).
- **Tampering / XSS (content):** note title/text, IDs, or markers reaching
  attributes (`href`, `id`, `aria-*`), selectors or markup. Mitigated by
  `useId()`-based DOM ids, accessible names as text children, `InlineText`
  without a note renderer inside notes (N5-N7).
- **Spoofing (UI):** bidi or line-break tricks in a title shown in the
  banner/announcement ("The leader opened note ...") to impersonate app
  text. Titles refuse bidi controls and line breaks (N4).
- **Elevation (cross-feature):** a client choosing `keepFinished` to keep
  or clear other members' finished flags. Only the leader can send
  `position.update`, and the leader already controls the page (and thus
  every reset), so no new capability; the risk is a correctness slip
  (option lost in the #185 merge, or set on a page move) (N9).
- **DoS:** a leader toggling notes rapidly to flood members with
  announcements, banners and glow timers; a 1000-block page re-scanned for
  numbering on every render (N8, N10, L1).
- **Information disclosure:** note text or IDs on the wire or in
  `sessionStorage` (only indexes, N11); a marker link copy leaking the join
  ticket (the ticket is stripped from the URL on arrival and a `#...`
  href replaces the fragment anyway; L2).

## 3. Findings in the plan

| # | Severity | Location | Issue | Fix |
| --- | --- | --- | --- | --- |
| L1 | Low | architecture 4.6 (announcement coalescer, banner) | Coalescing is per note (1 s), so a misbehaving leader can still produce up to 20 polite announcements a second plus a banner replacement per open. The leader is a semi-trusted role and the effect is local annoyance, not a breach. | Add a global cap: at most one note announcement per second across all notes (last one wins, or a summary "The leader changed N notes"), and at most one banner replacement per second. |
| L2 | Low | architecture 2 D2, 4.2 (`href="#" + domId`) | The marker `href` puts a React `useId()` value in the fragment. `preventDefault()` keeps it off the URL, but if the default action ever runs (handler error, assistive tech activation paths) a `hashchange` fires into `deep-link.ts`. Safe today because ids can never start with `#t=`, but this is an implicit coupling. | Prefix the DOM id with a constant that can never collide with the ticket prefix (for example `note-` + sanitised `useId()` + index), and add a test that a dispatched `hashchange` with a note fragment is ignored by the deep-link handler and does not clear state. |
| L3 | Low | ADR 0038 B1 (detail `note "x" is not in this page's notes`, `duplicate note "x"`) | The duplicate-ID check may run on IDs before the pattern refusal surfaces (order: zod structure -> duplicates); quoting must still be bounded. | Quote IDs only through the existing `quote()` helper (`QUOTE_MAX_LENGTH`), and only after the length/pattern check has passed; markers are already pattern-checked by the parser. |

No critical, high or medium finding.

## 4. Required controls (part of the plan)

- **N1 Position step 1 (structure).** `readStructure` accepts v3 only with
  own keys exactly `{v,pageIndex,notes}` or `{v,pageIndex,counts,notes}`
  (key count checked first; `Object.hasOwn` for each); `notes` must pass
  `Array.isArray`, then `length` 0-20 **before** any iteration, then each
  entry `typeof number`, `Number.isSafeInteger`, 0-19, not `-0`
  (normalise or refuse), strictly increasing (refuses duplicates and
  holes). Result is a fresh frozen array; the wire array is never kept.
  Any failure ignores the whole position (no page move). `decodePosition`
  (page-only) uses the same step 1.
- **N2 Position step 2 (book fit).** `notes` applies only when every index
  `< noteCounts[pageIndex]` of the member's own loaded book (0 for a page
  or book without notes; `[]` always fits); otherwise `notes: null`, the
  page is still followed, the last good state stays; never partly applied.
  `noteCounts` is an array built from the book, indexed only by the
  already-validated `pageIndex`.
- **N3 Encoder.** `encodePosition` builds a fresh object with exactly the
  version's keys from a fresh sorted copy of integers; a notes book always
  sends v3, a book without notes sends today's v1/v2 bytes (test).
  Largest v3 = 1375 bytes asserted, under the 1400 floor.
- **N4 Note fields.** Strict note objects; `notes` 1-20 checked before
  iterating; ID length <= 32 checked before `FLAG_ID_PATTERN`; IDs unique
  per page via `Set`; title 1-80, well-formed UTF-16, no bidi control
  characters, no line breaks; text 1-2000, not blank, ADR 0037 grammar, any
  `note` node refused. Every page marker resolved via a per-page `Map`.
  `notes` refused in v1/v2 (unknown field).
- **N5 No file text in attributes.** Marker `href`/`id`, `aria-controls`,
  `aria-labelledby`, region ids come from `useId()` plus integer indexes
  only; the accessible name "Note {n}: {title}" is a text child (visually
  hidden span), not `aria-label`; `data-note-index` is an integer. No note
  ID in the DOM.
- **N6 No links inside notes, unknown markers literal.** Note text renders
  through `InlineText` with no `renderNote`, so any `note` node there (only
  possible from an unvalidated document) is literal text; in page text an
  unknown ID renders its `source` as text, never as a link. Render never
  throws for an unvalidated document (test as planned).
- **N7 Rendering stays text-only.** All #186 controls (E1-E3) hold for
  `NoteMarker`, `NotesSection`, banner row 7 and `BannerSlot`'s action
  button; banner title through `PlainText`; announcements are plain
  strings into the existing live region. Sample `notes-mixed` added to
  `trusted-types.spec.ts` with zero CSP / Trusted Types violations; React
  DOM `innerHTML` site count unchanged.
- **N8 Leader cannot move member focus or scroll.** Leader changes only set
  open state, glow and announcements; `scrollIntoView` and `focus` run
  only from the member's own activation (marker, "Show", back). Test
  asserts no focus or scroll change on a member after a leader change.
- **N9 `keepFinished` only on same-page updates.** `sendSamePage` is the
  only caller that passes the option, with `groupPage !== null && page ===
  groupPage`; page moves, `group.create`, preview and "Bring group here"
  never pass it. Unit tests record the second argument of the fake
  `updatePosition` for note, repeat and page-move sends (as planned), so
  the rule survives the #185 merge.
- **N10 Bounded member work.** Glow timers at most one per note (20),
  cleared on page change/unmount/group change; coalescer timers cleared on
  unmount; numbering memoised per page object (O(text)); the reducer never
  grows with the number of updates received.
- **N11 Integers only off the device.** Position and the recovery copy in
  `sessionStorage` hold note indexes only; no ID, title or text is sent,
  logged or stored. No `console.*` with note content (boundaries ban).
- **N12 Group isolation.** Notes state is reset on group change or leave;
  a position for one `groupId` never updates another group's state;
  overrides are cleared on screen page change.

## 5. What I will check in code mode

- N1-N12 against the diff; `position.ts` step 1/step 2 line by line with
  the planned hostile cases (extra key, prototype keys, `notes` not an
  array, 21 entries, index 20, unsorted, duplicate, `-0`, `1.5`, hole).
- `NoteMarker`/`NotesSection` for any attribute or key derived from file
  text; `same-page.ts` callers; deep-link interaction (L2).
- `sessionStorage` recovery content; no new dependency; gitleaks, semgrep
  on the changed files, `npm audit --audit-level=high`.
