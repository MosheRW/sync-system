# Triage: #190 reader counted sections (PR #193)

Stack (merge bottom-up): #183 PR #189 → #186 PR #191 → #184 PR #192 →
#190 PR #193. Fixes land on the lowest branch that owns the code and are
merged upward.

## Round 1

Inputs: security code review round 1 (PASS, 1 low) and QA round 1 (FAIL,
1 blocking, 2 advisories, 1 unverified hunch) on PR #193, plus the
engineer's container report in the implementation summary.

### Counts
- Findings: 5 (REAL 5, NOISE 0, UNSURE 0). Three of them (S1, Q3, Q4) are owned by lower branches and triaged there.
- Owned here: FIX-NOW 2 (Q1, Q2). Redirected: S1 and Q4 → #183 S2 (FIX-NOW); Q3 → #186 Q1 (FIX-NOW).
- FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 0, ACCEPT 0, DISMISS 0, ASK-USER 0

### Findings

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| Q1 | QA finding 1 (blocking) | blocking → medium | REAL | FIX-NOW (`feat/190-reader-section-repeat`) | `apps/reader/src/group/use-group-repeat.ts:288-300`: the only filter on a remote announcement is `verse.pageIndex !== page`. Nothing checks this device's flags. Flags live in `ReadingScreen` (`components/ReadingScreen.tsx` `useFlags`, `visibleBlocks(page, flags.on)`) and never reach `useGroupRepeat` (`group/GroupReading.tsx:399-410`). In `content/samples/sections-mixed.json` the fourth section on page 2 has `"when": "extra"`. | This breaks control S10 of the approved plan ("never shown or announced while hidden"), so it's an unmet plan requirement, not a nicety. Fix: pass a shown predicate `(pageIndex, blockIndex) => boolean` into `useGroupRepeat` (read through `optionsRef`, like `ownIndex`), fed by the screen's current flags, and skip the push for a hidden item. Apply it to every counted item: hidden verses (#124) have the same gap, and the same predicate covers them at no extra cost. Test in `group-repeat.test.tsx`: a member with the flag off hears nothing when the leader taps the hidden section, and once the flag is on, the next change is announced. This is more than 20 lines because of the plumbing, but it's blocking and needs no new design decision. |
| Q2 | QA finding 2 (advisory) | advisory → low | REAL | FIX-NOW (`feat/190-reader-section-repeat`) | `apps/reader/src/content/schema-v3.ts:62`: `label: shortLabel(80)` fails first for an 81+ character label, so `labelCapByType` (line 70, `superRefine` at 97/108) never runs, and a verse gets "label is longer than 80 characters" although its cap is 32. | The book is still refused, but the error message is wrong, and an author who trims to 80 then gets a second error. Fix (no design decision): when a non-section block's `label` fails the 80 cap, report the 32-character message. Do this either where the structure issue becomes the detail, or by giving the field a type-blind bound only as a safety net and moving both caps into `labelCapByType`, keeping a bound before the bidi refine (S2). Add a test for an 81-character verse label, expecting the "32 characters" message, at top level and inside a section. |
| S1 | security A1 (low) | low → medium | REAL | FIX-NOW on `feat/183-reader-hanukca-display` (#183 triage S2) | `apps/reader/src/components/ReadingScreen.tsx:104` (`bannerSection`, from #183): quadratic `/\s*[\r\n]+\s*/g`, measured at ~170 ms on 20 000 spaces, on every render | The code is owned by #183. #190 only lets the first heading sit inside a section. After the fix is merged upward, `headingName` here and the banner may share one linear helper (optional). |
| Q4 | QA "unverified hunch" | hunch | REAL | same item as S1 (→ #183 S2) | Same as S1 | Duplicate. |
| Q3 | QA finding 3 + engineer container report | advisory → medium (flaky check) | REAL | FIX-NOW on `feat/186-reader-inline-emphasis` (#186 triage Q1) | `apps/reader/test/inline-parse.test.ts:356-364`, ratio 11.8 against a bound of 10 twice in the container. It passes locally (`npx vitest run test/inline-parse.test.ts`: 91/91). | A failing check can't be dismissed. The test is owned by #186. |

### Order for the engineer
Fix the lowest branch first and merge each fix upward with
`git merge --no-edit origin/<lower>` (no rebase, no force-push):
1. `feat/183-reader-hanukca-display`: #183 S1, S2.
2. `feat/186-reader-inline-emphasis`: merge #183, then #186 S1, Q1.
3. `feat/184-reader-linked-notes`: merge #186, then #184 S1, plus the Q3 decision if the user picks (b).
4. `feat/190-reader-section-repeat`: merge #184, then #190 Q1, Q2.

Branches stacked on #190 (`feat/194-author-notes-syntax`,
`feat/195-author-counted-sections`) need the same upward merge afterwards.

### Follow-up groups
None.

### ASK-USER
None on this PR. The stack has one open question: #184 Q3 (see `docs/issues/184/triage.md`).
