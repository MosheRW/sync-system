# Triage: #183 reader spread layout and theme (PR #189)

Stack (merge bottom-up): #183 PR #189 → #186 PR #191 → #184 PR #192 →
#190 PR #193. Fixes land on the lowest branch that owns the code and are
merged upward.

## Round 1

Inputs: security code review round 1 (PASS, 1 low) and QA round 1 (PASS,
1 housekeeping note) on PR #189, plus security A1 on PR #193, which points
at code this branch owns.

### Counts
- Findings: 3 (REAL 2, NOISE 1, UNSURE 0)
- FIX-NOW 2, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 0, ACCEPT 0, DISMISS 1, ASK-USER 0

### Findings

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| S1 | security (PR #189) A1 | low → low | REAL | FIX-NOW (`feat/183-reader-hanukca-display`) | `apps/reader/public/theme-init.js:4`: `var t = window.localStorage.getItem(...)` at the top level of a classic script, so it becomes `window.t` | One-word fix: `const t` (block-scoped inside `try`). The file stays under the 512-byte cap, and the sink deny-list in `test/build-output.node.test.ts:78-100` still passes. Optionally assert in `test/theme-init.node.test.ts` that the VM context has no `t` after the run. |
| S2 | security (PR #193) A1 + QA (PR #193) "unverified hunch" | low → medium | REAL | FIX-NOW (`feat/183-reader-hanukca-display`) | `apps/reader/src/components/ReadingScreen.tsx:90` (`bannerSection`): `(heading.text ?? '').replace(/\s*[\r\n]+\s*/g, ' ')`, called on every render at line 229 (not memoised). A local Node run of that regex on 20 000 spaces: **~170 ms per call**; a linear split/trim collapse on the same input: 0.01 ms. Heading text is capped at 20 000 (`content/limits.ts:7`). | The same quadratic pattern the #190 plan review rated medium (M1). Here it runs on every render of a spread book, not once per book, so a crafted `?src` book can make each re-render (count taps, announcements) cost ~0.2 s. It's local to the reader's own tab, so it isn't high. Fix: replace the regex with a linear collapse (bound the text first or split on line breaks and trim the pieces) and compute the banner in a `useMemo` on `[doc, page, flags]`. Add a timing test like the #190 `headingName` one. The `doc.title` uses of the same regex (lines 252 and 333) are bounded by `titleLength: 200`, so there's no need to change them, but the engineer may reuse the helper. #190's `headingName` (`content/repeat.ts` on #190) doesn't exist on this branch, so it can't be reused here; once this fix is merged upward, #190 may switch to the shared helper. |
| Q1 | QA (PR #189) finding 1 | housekeeping → none | NOISE | DISMISS | `gh pr view 189 --json body`: the body now shows "ADR (Accepted)" and all 10 chunks ticked | The orchestrator already fixed it. |

### Follow-up groups
None.

### ASK-USER
None.
