# Spec: #123 feat(reader): display verses (content schema v2)

## Problem / motivation

The public reader (`apps/reader`) shows content schema v1: pages of plain text blocks. Texts made of verses (psalms, prayers, liturgy, poetry stanzas) need more: verse labels, emphasis, quote marks, two-part lines, justified text, instruction lines and content shown only under a condition. This feature adds a general verse display capability as **content schema v2**, extending ADR 0004. v1 files keep working unchanged.

The exact field shape is the architect's decision (an ADR decided at Gate 2). This spec states user-visible behaviour only.

Issue: https://github.com/MosheRW/sync-system/issues/123

## User stories

- As a content author, I want to write verses with labels, a refrain split and instruction lines, so that a psalm or prayer reads the way printed books show it.
- As a reader, I want verse labels, emphasis and justified text, so that long verse pages are easy to scan and follow.
- As a group member, I want to see the same page as the leader, so that verse books sync like any other book.
- As an author, I want a block (for example a blessing said only on the first night of a holiday) to appear only when it applies, so that one book serves every night.

## Acceptance criteria

Schema and compatibility
- [ ] AC1: Content with `schemaVersion: 2` is accepted by the reader; the supported range becomes [1, 2].
- [ ] AC2: Every existing v1 file (all files in `apps/reader/content/samples/`) loads, renders and fingerprints exactly as before (same fingerprint values as on `main`).
- [ ] AC3: Validation of v2 stays strict (ADR 0004 C1): an unknown field, a v1 file using a v2-only field, and a malformed v2 file are all refused with the existing typed validation errors. An app on an older version still says "needs a newer app" for v2.
- [ ] AC4: A v2 file's fingerprint is deterministic (same file, same fingerprint, regardless of key order or whitespace) and changes when any v2 field changes. Tests cover it.
- [ ] AC5: v2 limits (counts and lengths) are fixed per version and documented in the reader README, like v1.

Display (each item is visible in a bundled sample and covered by a test)
- [ ] AC6: Verse label. A verse may have an optional label (for example Hebrew letters or numbers). It is shown before the verse text in the accent colour. A verse without a label shows none.
- [ ] AC7: First-word emphasis. For a verse without a label, the first word can be shown in the accent colour. It is opt-in (levels chosen by the architect), off by default, and never applied when the verse has a label.
- [ ] AC8: Quote marks. Verses can be shown with opening and closing quote marks. It is opt-in at book, page or verse level (the most specific wins) and off by default. The marks are display only; they are not part of the verse text.
- [ ] AC9: Two-part line. A verse can be given as two halves, shown as `A - B` on one line, with a visible separator between them. Both halves are plain text. The separator is not part of either half's text. On a narrow screen the line wraps without losing the separator.
- [ ] AC10: Justified text. Verse blocks can be shown justified, in RTL and LTR. It is opt-in and off by default, at the same levels as AC7.
- [ ] AC11: Instruction line. A short instruction (for example "before lighting say:") is shown in a style visibly different from verse text (distinct tokens; no label, emphasis, quote marks or justification). Screen readers can tell it apart from verse text.
- [ ] AC12: Direction and language. All v2 elements respect `dir` and `lang` set at book, page or block level, including mixed RTL and LTR on one page. Labels and separators are placed correctly in both directions.
- [ ] AC13: All colours, spacing and fonts come from design tokens (ADR 0002). Text from content is rendered only as React text children, never as HTML (the existing rule). Light and dark themes both pass the existing contrast checks.

Conditional content (proposed scope, see open questions Q1 to Q3)
- [ ] AC14: A block can carry a condition, a named flag (for example `first-night`). A conditional block is shown only when its flag is on. A file declares which flags it uses, with a label for each.
- [ ] AC15: The reader can turn a flag on or off with a visible, keyboard-accessible control, remembered on this device. A flag is off until the reader turns it on. A flag is never evaluated from the current date.
- [ ] AC16: Conditions apply to blocks inside a page only. The page count and page order never depend on a flag, so page indexes are identical for every member and the sync protocol is unchanged.
- [ ] AC17: A page whose blocks are all hidden by flags still exists and shows a clear, localised (en and he) message instead of an empty page. (Wording and placement are the designer's.)
- [ ] AC18: The fingerprint covers conditional blocks whether or not they are shown.

Sync, content and quality
- [ ] AC19: Verse books sync by page index like any book. No change to `packages/protocol`, the server or the position payload `{v:1,pageIndex}`.
- [ ] AC20: At least one new bundled sample is added under `apps/reader/content/samples/`, using only public-domain or self-written text. It covers every feature in AC6 to AC11 and AC14 (extending the style of `psalms-he.json`). It appears in the library and loads.
- [ ] AC21: Interface strings added by this feature exist in en and he (ADR 0003).
- [ ] AC22: Unit tests (validation, fingerprint, v1 regression), component tests and at least one e2e test (a verse sample loads and shows a label, a two-part line and an instruction line; a flag toggles a block) pass in CI. Existing checks stay green.
- [ ] AC23: Docs updated: reader README (v2 format, limits, an example), an ADR for schema v2 (accepted at Gate 2), `docs/conventions.md` if a project-wide choice is made, and a reader `CHANGELOG.md` entry.
- [ ] AC24: Accessibility: labels, instructions and the flag control are reachable and announced correctly by a screen reader; no information is conveyed by colour alone (the accent colour on labels and first words is an addition, not the only cue).

## Out of scope

- Repeat counter (tap-to-count badge synced to the group): separate backlog issue, linked in a comment.
- Authoring aid for writing or pasting verse texts: separate backlog issue, linked in a comment.
- Downloading texts from any external text source, and any related licence tooling. Not part of this repo, now or later.
- Any change to the sync protocol, server, position payload or the core client packages.
- Evaluating conditions from the calendar or date, location, or user profile.
- Pages that appear or disappear by condition (see Q1).
- New fonts, user-adjustable font size or per-user theme settings.
- Converting v1 files to v2 or a migration tool.
- A release or version bump of the reader (the release process owns that).

## Open questions (for Gate 1)

- Q1: Conditional pages. The request asks for conditional pages or blocks. If a page can be hidden by a flag that only some members set, members see different page counts and the shared page index points to different content. This spec proposes blocks only (AC16), which keeps the sync protocol untouched and fits the date. Is that enough? If whole conditional pages are required, the group must agree on the flags (for example the leader's flags travel with the position, which changes the protocol and adds work).
- Q2: Which conditions? This spec proposes manual named flags set on the reader's device (AC14, AC15), because no calendar logic is needed. Is a manual toggle acceptable for "first night of a holiday", or must the reader suggest it from the date (Hebrew calendar)? A date-based condition adds a calendar dependency and likely misses the 2 December target.
- Q3: Should a flag be shared across the group (the leader decides, members follow)? Without it, two members can see different text on the same page, though page indexes still match. This spec says no (device-local); confirm.
- Q4: Opt-in levels (first-word emphasis, quote marks, justify): book, page and verse as stated, or book and verse only? The architect proposes in the ADR; say now if you have a preference.
- Q5: Two-part separator. Is it always a dash (`A - B`), or should authors choose it per book?
- Q6: Verse labels: free text chosen by the author (Hebrew letters, numbers, anything), or also automatic numbering from the verse position? This spec assumes free text with no automatic numbering.
- Q7: Timing. Target merge is about 2 December 2026. If the date is firm, the proposed cut is: conditional content as proposed (Q1, Q2), and verse-level opt-in dropped if the ADR cannot be decided at Gate 2.
