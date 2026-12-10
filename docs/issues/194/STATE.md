# State: #194 feat(reader): notes syntax in the authoring aid
- Path: full
- Phase: validation
- Branch: feat/194-author-notes-syntax
- PR: #196 (draft, base feat/190-reader-section-repeat)
- Plan approved by user: yes (Gate 2, 2026-12-09)
- Security-sensitive: no (local offline CLI; output still strictly validated by the reader)
- Review rounds: 1
- Last updated by: qa
- Stacked on #193 (feat/190-reader-section-repeat), merge bottom-up (#193 -> #192 -> #191 -> #189)
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL from pm) → DONE
- engineer implement: opus (rule: architect Implementer model) → DONE
- qa review: sonnet (NEXT_MODEL from engineer) → PASS
- engineer fix: opus (rule: fix round) → DONE (README test updated after merging #190 7c123fa and #184 into the branch)
- qa re-check: opus (when in doubt: parser recovery edges) → PASS (after merges of #184 and #190)
## Gate 1 decisions (user, 2026-12-09)
- Q1: option A, `^<id> <title> | <text>`, one line per note, anywhere on its page, file order; `\^` escapes a leading `^` under schema 3 only.
- Q2: unreferenced note = warning with line number, output still written.
- Q3: architect decides -> #194 does not add the `schema` header; #186's aid chunk 5 adds it (precondition).
- Q4: v3 without notes unchanged; output with no v3 features byte-identical.
## Open questions
- none (section 2 preconditions verified before chunk 1: `schema` header and `AuthoredDocument.schemaVersion: 2 | 3`, `checkRichText`/`checkPlainField`, `CONTENT_LIMITS_V3.notesPerPage`, `notes` in `pageFieldsV3`, `pathLabel` for notes all present after merge a4a9a5f)
## Deviations from plan
- `richTexts` is not re-implemented in `tools/author/notes.ts`: the aid reuses the reader's `richTextsOf` and `pageNoteIds` from `src/content/notes.ts` (#184), so blocks and markers are read exactly as the reader reads them. Markers are collected per block line at parse time (`PageDraft.markers`), which also covers blocks beyond the keep cap.
- `parseNoteLine` returns `NoteLine | null` (the malformed-line message is one constant, `NOTE_SHAPE_ERROR`) instead of a `NoteLineError` object.
- `PageDraft` fields: `blocks`, `notes`, `declared` (every well-formed note line with its line), `markers`, `options`, `firstLine`; the plan's `noteLines` is `declared`.
- More than 20 notes on a page: the reader's error path is the page (`['pages', p, 'notes']` -> "Page p+1"), so it lands on the page's line, not a note line (architecture 4.5 said the note's line). No aid-side limit was added (AC13).
- The #186 inline helper is the existing `Parser.checkRichText` / `checkPlainField`; `plainFieldWarning` gained the field `note title`.
- The README had no "#184: authoring aid has no notes syntax yet" sentence to remove; the convert test that asserted the reader's refusal of a marker now asserts the aid's own error.
- AC4 byte-identity is pinned by SHA-256 of each existing fixture's output, taken from the pre-#194 aid (a4a9a5f) and verified identical (output, warnings and source map) before pinning.
## QA verdict (round 1)
- PASS: 15\/15 acceptance criteria met; reader tests, typecheck, build green; root lint fails only on ADR 0040 (stack A, #190). Details in the PR #196 review comment.
- Re-check after merges (2026-12-10, at cbe4786): PASS. Reader tests (2850 passed), typecheck, build and root lint green; README/CHANGELOG conflict resolutions and 1a49021 checked; no aid code changed since round 1. Details in the PR #196 comment.
