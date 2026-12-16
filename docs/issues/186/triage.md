# Triage: #186 reader inline emphasis (PR #191)

Stack (merge bottom-up): #183 PR #189 → #186 PR #191 → #184 PR #192 →
#190 PR #193. Fixes land on the lowest branch that owns the code and are
merged upward.

## Round 1

Inputs: security code review round 1 (PASS, 1 low) and QA round 1 (PASS,
2 notes) on PR #191, plus QA finding 3 on PR #193 and the engineer's
container report there, which point at a test this branch owns.

### Counts
- Findings: 4 (REAL 3, NOISE 1, UNSURE 0)
- FIX-NOW 2, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 0, ACCEPT 1, DISMISS 1, ASK-USER 0

### Findings

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| S1 | security (PR #191) A1 | low → low | REAL | FIX-NOW (`feat/186-reader-inline-emphasis`) | `apps/reader/tools/author/syntax.ts:635`: `this.error(lineNo, inlineIssueMessage(issue.code, codePointPosition(this.rawLine, offset)))` runs for every issue. `codePointPosition` (`src/content/inline.ts:389`) is an O(offset) scan. The cap only applies inside `error()` (`syntax.ts:229-230`), after the column is computed. | The aid is a local tool and the input is the author's own file, so the impact is low, but the fix is about 3 lines: in `checkRichText`, once `this.errors.length >= MAX_DIAGNOSTICS`, increment `droppedErrors` without computing the column. Add a test that a line with more than 100 issues reports "and N more errors". |
| Q1 | QA (PR #193) finding 3 + engineer report (PR #193, container `MODE=check` on 541b1b1) | advisory → medium (flaky check) | REAL | FIX-NOW (`feat/186-reader-inline-emphasis`) | `apps/reader/test/inline-parse.test.ts:356-364`: asserts `tLarge / Math.max(tSmall, 1) < 10` for 80k vs 20k. It failed twice in the release container (ratio 11.8). Locally `npx vitest run test/inline-parse.test.ts` passed (91/91, 1.4 s), and QA measured the raw ratio at 3.7-6.1. | A failing check is a fact, not noise: it would stop `RELEASING.md` step 2 again. The parser is linear; the problem is the test, which has a 1 ms floor under sub-millisecond small runs and little margin between 10 and quadratic 16. Test-only fix: larger inputs so both runs are well above the floor, the median of several runs, and a ratio closer to the 4x-vs-16x midpoint (or `n` vs `2n` with a bound of about 3). Keep the 20 000-character absolute bound. |
| Q2 | QA (PR #191) note 1 | note → none | REAL | ACCEPT | ADR 0037 A1 / B1 (accepted at Gate 2): an intraword lone `*` such as `5*3` opens an italic that never closes (`unclosed-italic`), and the error text tells the author to write `\*` | This is the accepted grammar, and the error message already tells the author what to do. Sample authors for #183/#184 just need to know about it. |
| Q3 | QA (PR #191) note 2 | note → none | NOISE | DISMISS | `font-synthesis: weight` follows ADR 0037 F1, accepted at Gate 2, which superseded `design.md` 4.2. The e2e test checks that style synthesis stays off. | The code follows the user's decision. |

### Follow-up groups
None.

### ASK-USER
None.
