# State: #183 feat(reader): display verses with the hadlakat-nerot spacing and layout
- Path: full
- Phase: implementation
- Branch: feat/183-reader-hanukca-display
- PR: #189
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
- Stack: #183 (bottom) → #186 (PR #191) → #184 (PR #192) → #190 (PR #193); merge bottom-up.
## Model log
- pm grooming: sonnet (default) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (architect `Implementer model: opus`) → in progress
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
## Gate 2 decisions (user, 2026-12-09)
- Plan approved. ADR 0036 accepted with every recommendation: A1 v3
  content field opt-in; B1 one enum `layout` (`"standard" | "spread"`) at
  book/page/block, refused on instruction blocks; C1 value name `"spread"`;
  D1 v3 stays open, no reader release until the top of the stack (#190)
  merges; E1 theme stored as plain `light`/`dark` under `reader:v1:theme`,
  absent = system; F1 same-origin classic `/theme-init.js` in `<head>`, no
  CSP change; G1 dark tokens duplicated under `[data-theme='dark']` with an
  equality test.
- Required security controls C1-C10 (security.md); advisories L1-L3
  addressed where cheap.
- #183 sends no position updates (parallel #185 PR #188 `keepFinished`).
## Open questions
- none
## Deviations from plan
- none
