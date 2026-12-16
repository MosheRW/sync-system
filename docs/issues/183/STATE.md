# State: #183 feat(reader): display verses with the hadlakat-nerot spacing and layout
- Path: full
- Phase: merged (571ff1c)
- Branch: feat/183-reader-hanukca-display
- PR: #189
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 2
- Last updated by: pm
- Stack: #183 (bottom) → #186 (PR #191) → #184 (PR #192) → #190 (PR #193); merge bottom-up.
## Model log
- pm grooming: sonnet (default) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (architect `Implementer model: opus`) → DONE
- qa validation round 1: opus → PASS
- engineer fix round 1: opus (rule) → DONE (S1, S2 from triage.md)
- qa validation round 2: opus (rule: round 2) → PASS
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
## QA verdict (round 1, 2026-12-09)
- PASS. Local checks (CI is billing-blocked): lint, typecheck, unit
  (reader 2260 passed, all workspaces green), build, e2e 44/44,
  `pnpm audit --audit-level=high` clean. All 14 acceptance criteria met;
  every listed deviation accepted. Non-blocking: PR body still says ADR
  0036 "Proposed" with unticked chunks; all 19 commits carry no
  Co-Authored-By trailers (session policy). Review comment on PR #189.
## Fix round 1 (engineer, 2026-12-10)
- S1: `theme-init.js` uses `const t` inside `try` (no `window.t`); new
  test checks the VM context gains no global and the file has no `var`.
  Still 357 bytes, sink tests green.
- S2: banner heading text goes through `bannerText`
  (`components/banner-text.ts`): cut to 1000 UTF-16 units (never inside a
  surrogate pair), then each white-space run holding a line break becomes
  one space (`/\s+/g` with a callback: linear, same output as the old
  pattern). The banner section is memoised on `[spreadDoc, doc, page,
  flags.on]`. Test: a 20 000-space heading stays under 20 ms.
## QA verdict (round 2, 2026-12-10)
- PASS. Checked on the top of the stack (aa28e1c): `pnpm audit
  --audit-level=high`, lint, typecheck, build, test (reader 2779 passed)
  and reader e2e 64/64, all exit 0. Reader unit tests on this branch tip
  (dd7fb0e): 2288 passed, 4 skipped. GitHub Actions: no checks reported
  (billing-blocked).
- S1 resolved: reverting `const t` to `var t` fails "leaves no global
  behind" (context gains `t`).
- S2 resolved: putting the old `\s*[\r\n]+\s*` regex back into
  `bannerText` (no slice) fails the 20 000-space timing test (240 ms vs
  20 ms) and the slice test. The banner is memoised on
  `[spreadDoc, doc, page, flags.on]`.
- 14/14 acceptance criteria still met (no regressions). No co-author
  trailers on the 28 commits (session policy). Review comment on PR #189.
## Open questions
- none
## Deviations from plan
- Chunk 2 also changes the README "Schema-version policy" range line
  (`1 to 2` -> `1 to 3`) so `readme.node.test.ts` stays green per chunk;
  the full v3 docs are in chunk 10. Tests that used version 3 as "too new"
  (`parse`, `app`, `compare`, `content-check`) now use version 4.
- `hasV2Features(doc)` in `content/schema.ts` replaces the two
  `schemaVersion === 2` gates (`repeat.ts`, `use-flags.ts`): a `>= 2`
  type guard, so TypeScript narrows to the v2/v3 document (C3).
- `InstructionBlockV3` is `InstructionBlockV2` (no `layout?: never`):
  `never` broke the canonical-JSON typing; the layout helpers read
  `layout` through a constant-value lookup instead (C4).
- `effective.ts` also exports `usesSpread(doc)` (does any level use
  spread), which decides whether the last-line pass runs.
- `ThemeToggle` announces the new setting through the reading screen's one
  shared polite live region (as the repeat counter does, #24 design 9)
  instead of its own `role="status"`: a second polite region broke the
  existing "one status region" tests and would double the polite regions.
  Still announced only after a press, never on load.
- `public/theme-init.js` uses `catch { ... }` (optional catch binding, with
  a comment) instead of `catch (e) {}`: ESLint's `no-unused-vars` and
  `no-empty`. Otherwise byte-for-byte the planned logic; 355 bytes.
- The `tokens.css` header comment was updated in chunk 7 (with the dark
  selectors it describes) instead of chunk 10.
- Banner props and `themeSlot` landed in chunks 6 and 8 respectively (the
  slot with the control that fills it).
- Extra commit `test(reader): pass the stored theme as an object in the
  no-flash check` fixes a typecheck error in chunk 9's e2e spec.
- Merged origin/main (e1600da, #185 finished button, ADR 0039) on
  2026-12-10: conflicts (reader CHANGELOG, i18n en/he, conventions ADR
  counter) kept both sides; `theme-toggle.test.tsx` now expects the page
  move's `{ keepFinished: false }` option. #183 itself sends no
  `keepFinished` (C9); the finished row's CSS tokens exist in both themes.
