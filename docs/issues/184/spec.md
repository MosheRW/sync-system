# Spec: #184 feat(reader): collapsible notes section linked to the page text, leader-synced

Issue: https://github.com/MosheRW/sync-system/issues/184
Stack: #183 (bottom) -> #186 -> #184; merge bottom-up. Stacked on #186.

## Problem
Pages cannot carry explanatory notes. Authors want a collapsible notes
section on a page, linked from markers in the text, whose open/closed state
follows the group leader like page and repeat counts do.

## Decisions (settled by the user, final)
1. Schema: each page gets an optional `notes` list; each note has an `id`, a
   `title` and `text`.
2. Links: a small numbered footnote-style marker in the text, written
   `[^note-id]`, parsed by the #186 inline parser. One shared schema change
   (v3, introduced by whichever issue in the stack comes first).
3. Leader open/close changes it for every member; a member may open/close
   locally until the leader's next open/close.
4. Several notes per page; more than one may be open at a time.
5. Tapping a marker opens the note and scrolls to it; a "back" link in the
   note returns to the marker.
6. Late joiners and reconnects see the current open/closed state at once,
   like page and repeat counts: leader-sent state on the position channel
   (as in ADR 0032); no server change expected.
7. Notes are collapsed by default.

## User stories
- As a book author, I want to attach notes to a page and link them from the
  text, so that readers can look up details without leaving the page.
- As a group member, I want to see the notes the leader opened, so that we
  read the same thing together, and still peek at a note myself.
- As a late joiner, I want to see the current open notes immediately.

## Acceptance criteria
- [ ] v3 schema accepts an optional per-page `notes` list (`id`, `title`,
      `text`); validation rejects duplicate ids on a page, empty id/title,
      oversize values, and a `[^id]` marker with no matching note (and a
      note never referenced is allowed or warned; documented). v1/v2 books
      and fingerprints are unchanged; older readers refuse v3 with the
      existing unsupported-version error.
- [ ] Note `text` accepts the #186 inline syntax (recommended: yes, so notes
      can use bold/italic; markers inside notes are not allowed, so no
      nested links). Tests cover both.
- [ ] `[^note-id]` renders as a small numbered marker (numbered in order of
      first appearance on the page) linking to its note; an unknown id
      renders as literal text and never throws.
- [ ] Each page with notes shows a notes section; every note is collapsed on
      first display of a page.
- [ ] Tapping a marker opens its note and scrolls it into view; a "back"
      link in the note returns focus and scroll to the marker. More than one
      note can be open at once.
- [ ] Leader open/close of a note is applied on every member's screen. A
      member can open/close locally; the next leader open/close of that note
      overrides the local state.
- [ ] A member joining or reconnecting sees the leader's current open notes
      at once, without any leader action (integration test with a second
      client).
- [ ] The leader's note state is carried on the position channel and is
      backward compatible: a book without notes sends exactly today's
      position bytes; no server code change (if one proves necessary, the
      architect raises it at Gate 2).
- [ ] Note state is per page; changing page resets all notes to collapsed
      (or the leader's state for that page); documented and tested.
- [ ] Accessibility: each note uses disclosure semantics (a button with
      `aria-expanded` and `aria-controls`, region labelled by the title);
      markers are links with an accessible name (for example "Note 2: title");
      Enter/Space toggle; Tab order is marker, then notes in order; the
      "back" link returns focus to the marker; after opening via a marker,
      focus moves to the note heading; opening/closing is announced
      politely.
- [ ] Reduced motion: with `prefers-reduced-motion`, expand/collapse and
      scroll-to are instant (no animation, `behavior: auto`).
- [ ] Works with RTL (Hebrew) and LTR pages; marker and back link are
      mirrored correctly; no horizontal scroll at phone width.
- [ ] Unit/component tests, an e2e test with two clients, invented fixture
      text only, an ADR (schema v3 `notes`, position-state extension),
      `docs/conventions.md` updated, short design note.
- [ ] Page count and page order are unchanged.

## Out of scope
Server or relay changes, inline emphasis syntax itself (#186), layout (#183),
the "finished" button (#185), editing notes in the reader, links between
notes, notes shared across pages.

## Open questions (with recommendations)
1. Does note text accept #186 syntax? Recommendation: yes (bold/italic), but
   no `[^id]` markers inside notes.
2. Is the leader's open state kept per page across navigation, or reset on
   page change? Recommendation: leader state travels with the position and
   is reset to collapsed when the leader changes page, so late joiners get
   one consistent state.
3. Note limits (count per page, title/text length). Recommendation: 20
   notes per page, title 80 chars, text 2000 chars; the architect confirms
   against ADR 0004/0028 limits.
4. Marker numbering when the same note is referenced twice. Recommendation:
   same number for both; "back" returns to the first marker (or the last
   one used).
