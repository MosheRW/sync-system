# State: #124 feat(reader): repeat counter for verses recited several times
- Path: full
- Phase: validation
- Branch: feat/124-repeat-counter
- PR: #169 (ready for review, base feat/123-verse-display)
- Plan approved by user: yes (Gate 2, 2026-12-03)
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: qa
## Model log
- pm groom: sonnet (default) → DONE
- designer: sonnet (default; badge follows #123 patterns) → DONE
- architect: opus (designer NEXT_MODEL + rule: sync-protocol state, security-sensitive) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (rule/Implementer model) → DONE
- qa round 1: opus (engineer NEXT_MODEL: subtle group state logic) → PASS
## Gate 2 decisions (user, 2026-12-03: all recommendations approved)
- ADR 0032: A1 (dense counts array by counted-verse ordinal) and B1 (version chosen by the book: books without `repeat` send byte-identical v1, books with `repeat` always send v2, new readers accept both). ADR 0032 Accepted; row in docs/conventions.md; next free ADR 0033.
- A3: "pending" = not yet handed to a connected sync client (no packages/client change).
- A4: documented exception to Gate 1 Q6: counts are in the sync client's per-tab sessionStorage recovery data (leader's tab only); the reader stores nothing (ADR 0032, README "Reloads, phone locks and storage", security C15).
- Design defaults D1-D5 and architecture defaults A1, A2, A5 accepted as written.
- Security controls C1-C15 mandatory; advisories fixed: M1 (bounded sends, test with an always-failing updatePosition; the hook returns ActionResult, it never throws), L1 (-0 normalised), L4 (key stride from the block limits, with a test), L5 (README 1400-byte minimum; create shows a payload-size error).
## QA verdict
- Round 1: PASS (lint, reader typecheck, vitest 1466/1466, build, Playwright 19/19 incl. repeat.spec.ts; AC1-AC22 met; all 14 commits signed). Deviations accepted. Notes: stale PR body (ADR shown as Proposed), next-free-ADR line conflicts trivially with main, leader zero-seed if role precedes position (no path found).
## Open questions
- None.
## Deviations from plan
- Stacked on #123 (PR #130, branch feat/123-verse-display); merge bottom-up (#123, #124, #125). Branch cut from origin/feat/123-verse-display, not main.
- Merged origin/feat/123-verse-display into this branch (merge commit) on 2026-12-03 before design.
- `RepeatView.countFor` also returns the verse's order on the page (`verseNumber`), and `onReset` gets the badge element, so names and focus return need no extra lookups.
- The verse row CSS (`.verseRow`) lives in `Verses.module.css`, not `RepeatCounter.module.css`, so the verse-run spacing selectors can see it.
- Page keys: `use-page-navigation.ts` skips elements inside `[data-own-keys]` (the counter cluster), since a focused button was not excluded before; tested in `reading-screen.test.tsx`.
- `ConfirmDialog` gained an optional `returnFocus` passthrough (focus back to the badge after a confirmed reset; on Cancel it goes back to Reset, the opener).
- L5: `errors.ts` maps `MESSAGE_TOO_LARGE` to a new message `errTooLarge` (en, he) instead of the generic create failure.
- Group, preview and create tests are in the new `group-repeat.test.tsx` (not added to `preview.test.tsx` / `verse-block.test.tsx`); a C9 grep test was added to `boundaries.node.test.ts`; `test/helpers/repeat.ts` holds the counted test book.
- The e2e trusted-types tour lists the new sample; `library-plugin.node.test.ts` lists it too.
