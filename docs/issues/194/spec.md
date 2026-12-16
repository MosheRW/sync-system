# Spec: #194 feat(reader): notes syntax in the authoring aid

Issue: https://github.com/MosheRW/sync-system/issues/194

Stacked on #193 (`feat/190-reader-section-repeat`) -> #192 (#184) -> #191 (#186) -> #189 (#183); merge bottom-up. The reader code for #184/#190 is not implemented yet; ADR 0037 and ADR 0038 are the contract.

## Problem / motivation

Content schema v3 (ADR 0038, #184) lets a page carry `notes` (`id`, `title`, `text`), linked from `[^note-id]` markers in the page's rich text (ADR 0037). The authoring aid (`apps/reader/tools/author`, #125) cannot write them: it only emits schema v2, and a `[^id]` in aid input gives a v3 reader error, so authors must hand-edit the JSON.

## User stories

- As a book author, I want to write per-page notes and their `[^note-id]` markers in the authoring aid, so that I get valid schema v3 `notes` without editing JSON by hand.
- As a book author, I want a line-numbered error when a marker, a note id or a note is wrong, so that I fix my text instead of a refused book.
- As a maintainer, I want output without notes to stay byte-identical, so that existing books and fixtures do not change.

## Facts the spec relies on (from the ADRs and the aid)

- ADR 0038 A1: per page, 1-20 notes; `id` 1-32 of `a-z0-9-`, unique on its page; `title` 1-80 characters, plain, one line, no bidi control characters; `text` 1-2000 characters, not blank, well formed, rich text (ADR 0037 grammar); an empty `notes: []` is refused.
- ADR 0038 B1: the reader refuses a `[^id]` that names no note of the same page, and a `[^id]` inside a note `text`. A note never referenced is allowed.
- ADR 0037 E1: the aid header `schema: 2 | 3` (default 2); v3 output sets `"schemaVersion": 3`; v2 output unchanged. Note: the aid on this branch does not yet have the `schema` header (the aid's #186 work is not implemented here), see Open questions.
- The aid is line based: header lines `key: value` up to the first blank line, then body lines with a leading marker (`#`, `>`, `[label]`, `@flag`, `!option`, `x<N>`), `---` as page break, `\` as line-start escape, ` | ` as the two-part separator. The reader's `parseContentText` owns all length and range checks (#125 AC2); the aid must not copy the limits.

## Acceptance criteria

Syntax and output
- [ ] AC1: With `schema: 3`, the aid accepts `[^note-id]` markers in verse text, halves and other rich-text fields, passing them through unchanged.
- [ ] AC2: With `schema: 3`, a page can declare its notes (id, title, text) using the syntax decided at Gate 1 (Q1). Notes belong to the page they are written in; the same id may be reused on another page.
- [ ] AC3: Output with notes is content schema v3 with a per-page `notes` array in the declared order, each note with fixed key order `id`, `title`, `text`; deterministic (same input gives byte-identical JSON).
- [ ] AC4: Output of input with no notes stays byte-identical to today (v2 with no `schema` header; v3 without notes is unchanged by this issue).
- [ ] AC5: Note title and text are taken literally apart from the ADR 0037 rich-text grammar for the text; the separator characters of the chosen syntax never appear in the output.

Schema gating
- [ ] AC6: Notes and `[^id]` markers need the explicit `schema: 3` header (ADR 0037 E1). With `schema: 2` or no header, a note declaration gives an error with its line number saying that notes need `schema: 3`. A `[^id]` in verse text under v2 is handled as today (plain text, reader decides); the aid adds no new v2 behavior beyond the note-declaration error.

Errors and warnings (each with the input line number)
- [ ] AC7: A `[^id]` marker on a page with no note of that id is an error, naming the id (ADR 0038 B1: the reader would refuse the book).
- [ ] AC8: A `[^id]` marker inside a note text is an error (no links between notes).
- [ ] AC9: A duplicate note id on one page, a malformed note line, and a note declared outside a page body are errors. An id outside the note-ID shape, an over-long title, over-long text or more than 20 notes on a page are reported through the reader's own validation, mapped back to the note's line (AC2/AC7 of #125 apply).
- [ ] AC10: A note that no marker references: severity decided at Gate 1 (Q2). Recommended: a warning (ADR 0038 B1 allows it).
- [ ] AC11: Errors never produce a partial file and the exit code is non-zero, as today; warnings do not fail the run.
- [ ] AC12: Diagnostics are capped like the existing ones ("and N more").

Validation and tests
- [ ] AC13: Output of every valid fixture passes the reader's own v3 `parseContentText`; no second copy of the schema, limits or the note-ID shape is written.
- [ ] AC14: Tests cover valid input (one note, several notes, same id on two pages, marker used twice, unreferenced note, RTL and LTR text) and each error and warning above, including line numbers.

Docs
- [ ] AC15: The README "Authoring aid" section documents the `schema` header, the note syntax with a neutral example, the errors and the v2 byte-identical guarantee. No real book or Sefaria text in examples, fixtures or docs.

## Out of scope

- Reader rendering, sync and open state of notes (#184).
- Counted sections and the section syntax (#190); #194 does not extend that syntax.
- Book-level notes shared across pages (rejected in ADR 0038 A3).
- Any change to the reader's limits or validation.
- Automatic numbering or re-ordering of notes in the file (the reader numbers by first appearance).
- Importing notes from an external source; the aid stays offline.

## Open questions

Resolved at Gate 1 (user, 2026-12-09):

- Q1 (resolved): **option A**. One line per note, `^<id> <title> | <text>`,
  anywhere on its page, collected in file order; the first ` | ` splits
  title from text. `\^` escapes a literal leading `^`, needed under
  `schema: 3` only.
- Q2 (resolved): an unreferenced note is a **warning** with its line number;
  the output is still written.
- Q3 (resolved, architect decides): #194 does **not** add the `schema`
  header; #186's authoring-aid chunk adds it and is merged below this branch
  (see `architecture.md` sections 2 and 3).
- Q4 (resolved): v3 output without notes is unchanged by #194; output with
  no v3 features stays byte-identical to today.

Original options, kept for reference:

Q1 (main): input syntax for the note list. All candidates keep notes per page, inside the page body, and use a new line-start marker `^`, which the aid does not use today (a verse that must start with a literal `^` is written `\^`, only under `schema: 3`). The aid stays line based.

- Option A, one line per note (recommended):
  ```text
  [a] First line of the page, see [^w1] and [^w2].
  [b] Another verse.
  ^w1 Short title | Text of the note, may use *emphasis*.
  ^w2 Other title | More text.
  ---
  ```
  Format: `^<id> <title> | <text>`; the first ` | ` splits title from text, as the aid already does for two-part lines. Notes may appear anywhere on their page; they are collected in file order. Pros: matches the one-line-per-item style, easy to diff, no new block rules. Cons: the 2000-character text is one long line; no line break inside a note (the text field's line-break rules are the reader's, so a break cannot be authored).
- Option B, header line plus indented text:
  ```text
  ^w1 Short title
    Text of the note, on one or more indented lines,
    joined with a space.
  ```
  Pros: readable long notes. Cons: first indentation-sensitive rule in the aid; a new "continuation line" concept; ambiguity with blank lines and leading spaces (spaces are trimmed today).
- Option C, notes grouped at the end of the page under a marker line:
  ```text
  ^notes
  w1 | Short title | Text of the note.
  w2 | Other title | More text.
  ---
  ```
  Pros: visually separated, one marker for the group. Cons: texts containing ` | ` need a rule for the third separator; a mode that ends only at `---`; slightly more parser state.

Recommendation: A.

Q2: a note that no marker references. Reader allows it (ADR 0038 B1; a flag can hide every marker, or a general note). Recommended: a warning in the aid (catches a mistyped id, does not block a deliberate one). Alternative: an error, which would refuse something the reader accepts; or silent.

Q3: the `schema` header (ADR 0037 E1) is not in the aid on this branch. Recommended: this issue adds it only if #186's aid work has not landed by implementation time (architect to check the stack); the `schema: 3` header must be accepted with the values `2` and `3`, with an error otherwise.

Q4: does the aid, when `schema: 3` is set and the book has no notes, change today's v3 output? Assumed no (AC4).
