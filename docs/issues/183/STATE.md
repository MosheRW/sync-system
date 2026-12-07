# State: #183 feat(reader): display verses with the hadlakat-nerot spacing and layout
- Path: full
- Phase: design
- Branch: feat/183-reader-hanukca-display
- PR: none
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: designer
- Stack: #183 (bottom) → #186 → #184; merge bottom-up.
## Model log
- pm grooming: sonnet (default) → DONE
## Gate 1 decisions (user, 2026-12-08)
- All acceptance criteria approved.
- Per-book opt-in for the hanukca layout; existing books unchanged. Reuse
  ADR 0028's book/page/block placement rules like the existing `justify`
  flag. The architect first checks whether a reader-side setting avoids a
  schema bump; otherwise #183 introduces content schema v3 and #186/#184
  reuse it.
- Banner second line comes from an existing field (page heading block or
  page title), omitted gracefully when absent.
- Scope = rows a-g: full-line justify incl. last line with a short-last-line
  fallback; ~0.5vmin word spacing; 150%/100% below 430px font; ~3vh
  viewport-relative block gap; ~567px max column with ~4vw padding;
  two-part verses with a dash between the halves (`parts`, ADR 0028);
  centred two-line header banner + light/dark toggle, persisted, no theme
  flash.
## Open questions
- Design Q1-Q3 (design.md section 12): toggle in every book or opted-in
  books only; "follow system" reset; carry-forward section heading.
## Deviations from plan
- none
