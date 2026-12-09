# State: #194 feat(reader): notes syntax in the authoring aid
- Path: full
- Phase: architecture
- Branch: feat/194-author-notes-syntax
- PR: #196 (draft, base feat/190-reader-section-repeat)
- Plan approved by user: no
- Security-sensitive: no (local offline CLI; output still strictly validated by the reader)
- Review rounds: 0
- Last updated by: architect
- Stacked on #193 (feat/190-reader-section-repeat), merge bottom-up (#193 -> #192 -> #191 -> #189)
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL from pm) → DONE
## Gate 1 decisions (user, 2026-12-09)
- Q1: option A, `^<id> <title> | <text>`, one line per note, anywhere on its page, file order; `\^` escapes a leading `^` under schema 3 only.
- Q2: unreferenced note = warning with line number, output still written.
- Q3: architect decides -> #194 does not add the `schema` header; #186's aid chunk 5 adds it (precondition).
- Q4: v3 without notes unchanged; output with no v3 features byte-identical.
## Open questions
- Implementation waits for #186 chunk 5 (aid `schema` header) and #184's schema chunk (`notes`, `CONTENT_LIMITS_V3`, `pathLabel` notes) to be pushed and merged down to this branch (architecture.md section 2).
## Deviations from plan
- none
