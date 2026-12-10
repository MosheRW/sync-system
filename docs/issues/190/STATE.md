# State: #190 feat(reader): repeat counter for a whole section, not only a verse
- Path: full
- Phase: merged (571ff1c)
- Branch: feat/190-reader-section-repeat
- PR: #193 (ready for review, base `feat/184-reader-linked-notes`)
- Plan approved by user: yes (Gate 2, 2026-12-09)
- Security-sensitive: yes (new nested `section` structure in untrusted v3 content; position decoder length now covers sections; see architecture.md 11)
- Review rounds: 2
- Last updated by: pm
- Stack: #183 (bottom) → #186 → #184 → #190; merge bottom-up. Stacked on #184.
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: opus (default) → DONE (ADR 0040 Proposed; recommends engineer on opus)
- security plan: opus (rule) → PASS (0 critical, 0 high, 1 medium M1, 3 low L1-L3; required controls S1-S14 in security.md)
- engineer implement: opus (architect's `Implementer model:`) → DONE (9 chunks; all local checks green)
- qa validation round 1: opus (orchestrator) → FAIL (1 blocking: S10, a flag-hidden section is still announced to a member, `use-group-repeat.ts:288-300`; 2 advisory: v3 verse label >80 reports the 80 cap; #186 timing test `inline-parse.test.ts` is environment-sensitive, fix on #186). Checks 7/7 green, ACs 15/15 met.
- engineer fix round 1: opus (rule) → DONE (Q1, Q2 from triage.md)
- qa validation round 2: opus (rule: round 2) → PASS
## Gate 1 decisions (user, 2026-12-09)
- Counted section = a wrapper block (`section` with `repeat` and its own `blocks`); cannot cross pages; ADR decides details.
- A verse with its own `repeat` inside a counted section is forbidden (validator error).
- `when` only on the wrapper; a hidden section shows no badge but keeps its ordinal slot.
- Badge at the end of the section (designer confirmed, design 4.2); accessible name = optional `label`, else first heading, else "section n"; one shared ordinal space and `counts` array with verse counts, document order; one shared cap of 256 counted items (ADR 0032).
- Badge behaviour as #124 (+1 per tap, stops at N, done, Reset; solo and group; leader-only counting; late joiners see counts).
- Downstream need (Hanukca #5): one page with two counted sections of N=7; invented example text only.
## Gate 2 decisions (user, 2026-12-09)
- ADR 0040 accepted with every recommendation: A1 (label 1-80), B1, C1, D1, E1, F1.
- Design defaults O1-O4 kept ("section n"/"קטע n", no jump back, boundary line, reserved Reset slot for sections only).
- Deviation accepted: section group named with `aria-label` (computed name), not `aria-labelledby`.
- Required security controls S1-S14 (incl. the M1 fix) and L1-L3 are part of the plan.
## QA verdict
- Round 1 (2026-12-10): FAIL. Blocking: S10 (hidden section announced to a member). Advisory: verse label >80 error text; #186 timing test flaky in constrained containers (raw ratio 3.7-6.1 locally, linear). Review comment on PR #193.
- Round 2 (2026-12-10): PASS. Checks on aa28e1c all exit 0: audit, lint,
  typecheck, build, test (reader 2779 passed, 4 skipped), reader e2e
  64/64. Q1/S10 resolved: deleting the `isShown` skip in
  `use-group-repeat.ts` fails both new S10 tests (hidden verse and hidden
  section announced). Q2 resolved: the pre-fix `schema-v3.ts` fails the
  three new label-cap tests. `onFlagsChange`/`blockShown`/`isShown`
  reviewed: counted items are top-level only, the ref starts empty (safe:
  hides every `when` block), no regressions. 15/15 ACs met. No co-author
  trailers on the 21 commits (session policy). Review comment on PR #193.
## Fix round 1 (engineer, 2026-12-10)
- Merged origin/feat/184-reader-linked-notes (the #183, #186 and #184
  round 1 fixes).
- Q1 (S10, blocking): `useGroupRepeat` takes `isShown(pageIndex,
  blockIndex)`, read through `optionsRef` like `ownIndex`; a remote change
  to a counted item this device hides by its own flags is skipped, for
  sections and verses alike. `ReadingScreen` reports its flags through a
  new `onFlagsChange` prop (effect on mount and on each change);
  `GroupReading` keeps them in a ref and checks the top-level block with
  the new `blockShown` (`ContentBlock.tsx`, also used by `visibleBlocks`).
  The baseline still moves on every change, so turning the flag on never
  replays an old change. Tests (`group-repeat.test.tsx`): a member with
  the flag off hears nothing for the hidden verse (#124 book) or section
  (sections book); after turning the flag on in What to show, the next
  change is announced.
- Q2: the v3 `label` field no longer has its own length cap; the
  character checks (well-formed, bidi) run only for a label of at most 80
  (zod `when`), so the length bound still comes first (S2).
  `labelCapByType` now applies both caps: 80 on a section, 32 on any
  other block. Tests: an 81- and a 500-character verse label report the
  32 cap at the top level and inside a section; a long label with a bidi
  control is refused for its length. Supersedes the "Side effect" note in
  the label-caps deviation below.
## Open questions
- none
## Implementation notes
- `keepFinished` (ADR 0039): #185 is merged into the stack, so it is covered both by the unit test (`group-repeat.test.tsx`, `updatePosition` second argument for a section tap, a section Reset and a page move) and by the browser test (`e2e/sections.spec.ts`: a member's finished flag survives a section tap, a page move clears it).
- Section names (S7, M1, L1): `headingName` in `content/repeat.ts` slices the heading to 320 UTF-16 units (no split surrogate pair), strips bidi controls (the exported `BIDI_CONTROL`), collapses white space with `/\s+/g`, trims, cuts to 80 code points with "…". It runs once per loaded book inside `buildRepeatTable` (memoised per document); `countedName` only wraps the stored string. The 20 000-character hostile heading test runs well under 20 ms.
- Child mode (S9, L2): `RepeatSection` renders children through `SectionChild`, which renders nothing for a nested section or an unknown type and passes no index, page index or repeat view.
## Deviations from plan
- Design 6.1: the section group is named with `aria-label` (same computed, truncated name) instead of `aria-labelledby` the heading (architecture.md 2); accepted at Gate 2.
- Label caps (architecture 5.1 / security L3): one v3 `label` field of `shortLabel(80)` plus an object-level refinement that reports a non-section label over 32 with the structure step's own "label is longer than 32 characters" (v2 field definitions untouched; v2 output unchanged). Side effect: a v3 verse label longer than 80 reports the 80 cap (it is still refused). v3 is unreleased (ADR 0040 F1).
- `RepeatView` gains `itemAt(pageIndex, blockIndex)` (architecture 4.1 allowed it) so a section is named before its counts are known.
- `repeatSectionN` (i18n) and the section branch of `countedName` landed in chunk 4 with the table (their test needs both), not chunk 5.
- The #186 inline-grammar and #184 note-reference validation hooks walk section children in chunk 3 (rule 14 is part of validation); chunk 6 covers the renderer-side walks (note numbering, back links, banner).
- `canonical-json.ts`: only the depth comment changed (7 levels), `MAX_DEPTH` stays 32 (S14).
