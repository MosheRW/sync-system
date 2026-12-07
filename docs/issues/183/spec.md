# Spec: #183 feat(reader): display verses with the hadlakat-nerot spacing and layout

Issue: https://github.com/MosheRW/sync-system/issues/183
Stack: #183 (bottom) -> #186 (inline bold/italic) -> #184 (notes); merge bottom-up.

## Problem
The hadlakat-nerot app (MosheRW/hanukca, read-only reference) is considered
easier to read aloud than the main reader. The reader should be able to
display verses with the same spacing, line layout and alignment.

## Decisions (settled by the user, final)
- Scope is all rows a-g of the difference table in the issue.
- Mapping: each paragraph ("chapter") in hanukca = ONE PAGE in our reader.
  Rows a-f style one page's text like one hanukca paragraph; row d applies
  to pages with several blocks.
- Rows: (a) full-line justify including the last line; (b) extra explicit
  word spacing; (c) font size 150% on wide screens, 100% below 430px wide;
  (d) viewport-relative spacing between blocks; (e) content column
  max-width about 567px; (f) two-part verses with a dash between the
  halves; (g) centred two-line header banner (book name over section) plus
  a light/dark toggle, as page chrome.
- Out of scope: book content, fonts (#176), sync protocol, the timer pill.
- The reference project is never modified. No Hanukkah/Sefaria content in
  this public repo; test fixtures use invented text.

## Findings (PM)
- Row f is already modelled: ADR 0028 has verse blocks with a two-element
  `parts` array and a dash separator that is not in the text. The issue
  table said "not modelled"; this is presentation work only (match the
  hanukca dash placement/spacing), no new content shape.
- ADR 0028 already has an optional `justify` flag (book, page, block level,
  closest wins). The layout below can build on or extend it.

## User stories
- As a group leader or reader, I want verses laid out like in the
  hadlakat-nerot app, so that the text is comfortable to read aloud.
- As a reader, I want the book name and section in a banner and a
  light/dark toggle, so that I always know where I am and can pick a theme.

## Acceptance criteria
- [ ] (a) With the hanukca layout on, every line of a verse is spread edge to
      edge, including the last line (`text-align-last: justify` or
      equivalent); verified in a browser test on a multi-line verse.
- [ ] (a) A very short last line (for example one or two words) does not
      render as a stretched gap: a documented fallback applies and is tested.
- [ ] (b) Explicit word spacing (hanukca value, about 0.5vmin) is applied to
      verse text.
- [ ] (c) Verse font size is 150% of the base on wide screens and 100%
      below 430px viewport width; it still scales with the user's
      text-size/zoom setting.
- [ ] (d) The gap between blocks on a page is viewport-relative (hanukca
      value, about 3vh) instead of the fixed token, and applies to pages
      with several blocks.
- [ ] (e) The content column is at most about 567px wide, with viewport-
      relative side padding (about 4vw), centred.
- [ ] (f) A verse with `parts` shows both halves with a dash between them,
      laid out as in hanukca (halves spread across the line, dash between);
      the dash is not part of the text, copy, or fingerprint.
- [ ] (g) A centred two-line banner shows the book name over the current
      section; the section comes from the page's content (or is omitted
      gracefully when absent).
- [ ] (g) A light/dark toggle is reachable on every reading page, its choice
      persists across reloads, and it works with the existing theme
      handling (no flash of the wrong theme, contrast stays within the
      token rules).
- [ ] Hebrew/RTL, Arabic and LTR verses stay correct (direction, quote
      handling, line height) with the layout on.
- [ ] Books that do not opt in (or all books, depending on the open
      question) render per the decision; existing tests stay green, and the
      change is recorded in an ADR and `docs/conventions.md`.
- [ ] Layout works at phone width (below 430px), tablet and desktop, with no
      horizontal scroll.
- [ ] Covered by unit/component tests and a browser (e2e) test with invented
      fixture text, plus a short design note.
- [ ] The group sync protocol, page count and page order are unchanged.

## Out of scope
Book content, fonts (#176), sync protocol, the timer pill, inline
bold/italic (#186), notes (#184).

## Open questions (Gate 1)
1. **Per-book option vs new default for all books.**
   - Per-book (new optional field, for example a display/layout mode on the
     document): existing books and fingerprints are untouched; needs a
     schema bump per ADR 0028/0004 (strict: any new field means a new
     version). #186/#184 will bump to v3 anyway, but #183 lands first in the
     stack, so either #183 introduces v3 and the later issues build on it,
     or the field waits for their bump (blocks this issue).
   - New default for all books: no content or schema change, simplest, but
     every existing book changes look at once (including full justification
     of last lines, which can look stretched), and there is no opt-out.
   - Recommendation: per-book opt-in, reusing the existing v2 `justify`
     placement rules where possible. If it can be expressed with a
     reader-side setting (not content), no schema bump is needed at all; the
     architect should check this first. Otherwise introduce v3 in #183 and
     let #186/#184 reuse it. Row f needs no new representation either way
     (`parts` already exists), so it does not constrain this choice.
2. Is the banner section name taken from an existing field (heading block,
   page title) or does it need a new content field (which would also need
   the schema bump)? Recommendation: reuse an existing field.
