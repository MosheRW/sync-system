# State: #183 feat(reader): display verses with the hadlakat-nerot spacing and layout
- Path: full
- Phase: architecture
- Branch: feat/183-reader-hanukca-display
- PR: #189
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
- Stack: #183 (bottom) → #186 → #184; merge bottom-up.
## Model log
- pm grooming: sonnet (default) → DONE
- security plan: opus (rule) → PASS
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
## Design decisions (user, 2026-12-08)
- Theme control is shown on EVERY reading page (all books, not only
  opted-in ones); it is the one part of #183 not gated by the per-book
  opt-in. It is 3-state (system / light / dark); default with no saved
  choice = system. Saved choice persists across reloads, applies app-wide,
  no theme flash; state announced, keyboard operable.
- Banner line 2 on a page with no heading is left out (no carry-forward).
## Open questions
- Gate 2: ADR 0036 choices A-G (see architecture.md section 2).
- Gate 2: no reader release between the #183 and #184 merges (v3 stays open, ADR 0036 D1).
## Deviations from plan
- none
