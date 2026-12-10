# State: #195 feat(reader): counted sections in the authoring aid
- Path: full
- Phase: validation
- Branch: feat/195-author-counted-sections
- PR: #197 (ready for review, base feat/194-author-notes-syntax)
- Plan approved by user: yes (Gate 2, 2026-12-09, incl. S-a..S-h)
- Security-sensitive: no (local offline CLI; output still strictly validated by the reader)
- Review rounds: 1
- Last updated by: qa
- Stacked on #194 (feat/194-author-notes-syntax, PR #196) → #193 → #192 → #191 → #189, merge bottom-up
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL from pm) → DONE
- engineer implement: opus (rule: architect Implementer model) → DONE
- qa review: opus (when in doubt: parser recovery edges) → PASS
## Gate 1 decisions (user, 2026-12-09)
- Q1: option A, `::: x7 @flag | Label` opens, bare `:::` closes; reuses `x<N>`, `@flag`, ` | `; `\:::` escape.
- Q2: nested section = the aid's own line-numbered error (ADR 0040 B1).
- Q3: per #194's plan; the `schema` header is not added here (#186 aid chunk 5 adds it).
- Q4: a `^` note line inside a section is allowed (page-level note).
- Q5: empty label after ` | ` is an error.
- Output with no sections stays byte-identical.
## Open questions
- none (Gate 2 decided S-a..S-h; stack exports P1-P7 verified on b9e10de before chunk 1)
## Deviations from plan
- P7: the reader's `richTextsOf` lives in `src/content/notes.ts` (not `richTexts` in `tools/author/notes.ts`). `tools/author/notes.ts` is unchanged: child markers are collected per child line in `addBlock` (the aid reads children line by line), so a child marker counts as a reference and an unknown one is reported on the child's line without a recursion in `notes.ts`.
- P3: `AuthoredSection` as a whole is not assignable to `SectionBlockV3` (the aid's flat leaf type with a `type` union does not narrow to the `ChildBlockV3` union). The compile-time check in `author-sections.node.test.ts` checks the wrapper fields against `Omit<SectionBlockV3, 'blocks'>` and each leaf kind against `ChildBlockV3` instead.
- `REPEAT_TOKEN` and the bad-repeat message moved to `sections.ts` (shared by both parsers); `SectionFrame` extends `SectionOpen` and carries a `kept` flag; no `labelColumn` (no column is reported for the label).
- An unclosed section at the end of the input gets only "never closed" (not also "has no blocks"), one error per mistake (S-g); an empty section ended by `---` gets both the `---` error and the empty error.
- `KEEP_BLOCKS` now reads `CONTENT_LIMITS_V3.blocksPerPage` (same value as v2) and counts wrappers and children through a `kept` counter on `PageDraft`.
- Three existing #186/#194 assertions in `author-syntax.node.test.ts` read `.text` on `AuthoredBlock`; changed to `toHaveProperty('text', ...)` because `AuthoredBlock` is now a union with `AuthoredSection` (same checks).
## QA verdict (round 1)
- PASS: 17/17 acceptance criteria met; reader tests (2975 passed), typecheck, build and root lint green locally (Actions billing-blocked). S-a/S-b gating and S-g recovery probed on the CLI with invented input. Two advisories (S-e message for `[a] ::: x2`; a late `:::` after a `---` inside a section gives a second error). Details in the PR #197 review comment.
