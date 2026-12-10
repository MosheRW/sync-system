# State: #186 feat(reader): bold and italic inline emphasis in book content
- Path: full
- Phase: merged (571ff1c)
- Branch: feat/186-reader-inline-emphasis
- PR: #191 (base feat/183-reader-hanukca-display)
- Plan approved by user: yes (Gate 2, 2026-12-09)
- Security-sensitive: yes (parses and renders untrusted content strings; Trusted Types CSP must hold)
- Review rounds: 2
- Last updated by: pm
- QA verdict (round 1): PASS (13/13 AC met; lint, typecheck, build, audit, unit, e2e green locally)
- Stack: #183 (bottom) → #186 → #184; merge bottom-up. Stacked on #183
  (origin/feat/183-reader-hanukca-display merged in twice, merge commits, no rebase).
## Model log
- architect architecture: opus → DONE (plan, ADR 0037 Proposed; Implementer model: opus)
- pm grooming: sonnet (default) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (Implementer model) → stopped after chunk 3 on the usage limit (no partial work lost)
- engineer continue: opus (rule) → DONE (chunks 4-7, checks green)
- qa validation round 1: Claude Opus 5.5 → PASS
- engineer fix round 1: opus (rule) → DONE (S1, Q1 from triage.md)
- qa validation round 2: opus (rule: round 2) → PASS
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
  slant anywhere; same muted style under READER_FONTS=system for consistency.
- Arabic italic is colour-only (muted, upright, no tracking).
## Gate 2 decisions (user, 2026-12-09)
- ADR 0037 accepted with A1, B1, C1, D1, E1, F1 (all recommendations).
- ADR 0036 D1 holds: v3 stays open, no reader release until #190 merges.
- Security controls E1-E10 required; L1-L3 addressed (scaling-ratio timing
  test, slice-based text leaves, no echo of the `schema` value).
## Fix round 1 (engineer, 2026-12-10)
- Merged origin/feat/183-reader-hanukca-display (its round 1 fixes S1, S2).
- S1: `checkRichText` counts an inline issue as dropped once the error
  list holds `MAX_DIAGNOSTICS`, without computing its code-point column.
  Test `author-syntax-cap.node.test.ts`: 150 issues on one line give 100
  errors plus "and 50 more errors", and the column helper runs 100 times.
- Q1 (test only): the inline scaling check now compares 50 000 and
  200 000 characters, each timed as the median of five batches whose size
  is calibrated to ~10 ms, with a ratio bound of 8 (linear ~4, quadratic
  ~16). The 20 000-character absolute bound stays. Five local runs green.
## QA verdict (round 2, 2026-12-10)
- PASS. Top-of-stack checks (aa28e1c) all exit 0: audit, lint,
  typecheck, build, test (reader 2779 passed), reader e2e 64/64. Reader
  unit tests on this branch tip (5260a04): 2510 passed, 4 skipped.
- S1 resolved: removing the early `continue` past `MAX_DIAGNOSTICS` fails
  `author-syntax-cap.node.test.ts` (150 column computations, expected 100).
- Q1 resolved: the scaling test (`inline-parse.test.ts -t "linear time"`)
  passed 6/6 standalone runs while the full suite, e2e and three other
  reader suites ran in parallel, and in all 4 full reader suite runs.
- 13/13 acceptance criteria still met. No co-author trailers on the 26
  commits (session policy). Review comment on PR #191.
## Open questions
- none
## Deviations from plan
- `splitAtPlainOffset` / `firstWordSplit` take an optional `onPart`
  callback so both parts of an italic run split by the first word keep the
  script class of the whole run (architecture 4.3); `InlineText` takes an
  optional `cursiveOf`, and `useRichText` / `useFirstWordSplit` memoise the
  parse (E6).
- `hasEmphasis` and `isWhitespaceCode` added to `src/content/inline.ts`
  (shared by the aid; the whitespace test is pinned to `/\s/u` over the BMP).
- A separate `test(reader): cover the script class of italic runs` commit
  holds the `firstStrongScript` cases that missed the chunk 4 commit.
- The parser scaling test (L1) compares 80 000 to 20 000 characters (limit
  10x; linear is about 4x, quadratic 16x) after it flaked at 40k/20k < 3x
  while lint ran in parallel.
- Style tests for `Inline.module.css`, the token and the first-word override
  live in `test/tokens.node.test.ts`; the sample's fingerprint is pinned in
  `test/samples-fingerprint.node.test.ts`; the README also documents the new
  inline fingerprint vector.
- Merged feat/183 (which now carries origin/main e1600da, #185 finished
  button, ADR 0039) on 2026-12-10: the ADR counter conflict now reads
  "next free 0041"; `inline-text.test.tsx` expects the page move's
  `{ keepFinished: false }` option. #186 sends no `keepFinished` itself.
## QA round 1 (2026-12-09)
- Verdict PASS; review comment on PR #191. All 13 AC met; deviations accepted.
- Local re-run on d70b36c: `pnpm lint` (full, incl. a2350df/33869d1) 0,
  `pnpm typecheck` 0, `pnpm build` 0, `pnpm audit --audit-level=high` 0,
  `pnpm test` 0 (reader 2481 passed, 4 skipped), reader `test:e2e` 0 (48 passed).
- No co-author trailers on the 19 commits (session policy), listed in the review.
## Checks (local, 2026-12-09; GitHub Actions is billing-blocked)
- `pnpm audit --audit-level=high` 0, `pnpm lint` 0, `pnpm typecheck` 0,
  `pnpm build` 0, `pnpm test` 0 (reader 2481 passed, 4 skipped),
  `pnpm --filter @mosherw/sync-system-reader test:e2e` 0 (48 passed).
