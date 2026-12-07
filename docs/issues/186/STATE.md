# State: #186 feat(reader): bold and italic inline emphasis in book content
- Path: full
- Phase: design
- Branch: feat/186-reader-inline-emphasis
- PR: none
- Plan approved by user: no
- Security-sensitive: yes (renders content strings; Trusted Types CSP must hold)
- Review rounds: 0
- Last updated by: designer
- Stack: #183 (bottom) → #186 → #184; merge bottom-up. Stacked on #183.
## Model log
- pm grooming: sonnet (default) → DONE
## Gate 1 decisions (user, 2026-12-08)
- All acceptance criteria approved; spec recommendations accepted.
- Syntax applies in verse text, prose, `parts` halves and note text (not
  headings, labels or titles).
- First-word highlight is computed on the plain text and wins over emphasis.
- Length limits and the fingerprint use the raw string including markers.
- Hebrew "italic" = a distinct style picked by the designer (lighter weight
  or secondary colour), no synthesized slant, no new font (bundled fonts
  ship 400 and 700 only, #176). Latin keeps real italic (check what the font
  stack provides). Arabic: designer decides and justifies.
- Schema v3 is introduced by #183 if it needs one, otherwise by #186.
## Open questions
- Design Q1 (Latin italic is synthesized: no italic face in the bundled or
  Google fonts) and Q2 (Arabic colour-only emphasis), design.md section 11.
- Which fields accept the syntax; interaction with first-word highlight, quotes, limits (recommendations in spec).
- Who introduces schema v3 (depends on #183 Gate 1).
## Deviations from plan
- none
