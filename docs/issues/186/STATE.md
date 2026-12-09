# State: #186 feat(reader): bold and italic inline emphasis in book content
- Path: full
- Phase: architecture
- Branch: feat/186-reader-inline-emphasis
- PR: #191 (draft, base feat/183-reader-hanukca-display)
- Plan approved by user: no
- Security-sensitive: yes (parses and renders untrusted content strings; Trusted Types CSP must hold)
- Review rounds: 0
- Last updated by: security
- Stack: #183 (bottom) → #186 → #184; merge bottom-up. Stacked on #183.
## Model log
- architect architecture: opus → DONE (plan, ADR 0037 Proposed; Implementer model: opus)
- pm grooming: sonnet (default) → DONE
- security plan: opus (rule) → PASS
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
## Design decisions (user, 2026-12-08)
- Latin (and any non-Arabic script) "italic" uses the same style as Hebrew:
  upright, `--color-text-muted`, `--emphasis-tracking`. No synthesized
  slant anywhere (`font-synthesis: none`); same muted style under
  READER_FONTS=system for consistency.
- Arabic italic is colour-only (muted, upright, no tracking).
## Open questions
- Gate 2: ADR 0037 options A-F (recommended A1, B1, C1, D1, E1, F1).
- Gate 2: confirm ADR 0036 D1 (no reader release between the #183 and #184 merges).
- Implementation order: #186 chunks 3+ need #183's schema v3 code merged into this branch first.
## Deviations from plan
- none
