# Triage: #195 counted sections in the authoring aid

## Round 1

PR #197, reviews: QA PASS (2 advisories), security PASS (no findings).

Counts: 2 findings (Q1, Q2; S: none). 2 REAL, 0 NOISE, 0 UNSURE.
Dispositions: FIX-NOW 0, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 0, ACCEPT 2, DISMISS 0, ASK-USER 0.

| ID | Source | Severity | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| Q1 | QA | advisory -> low | REAL | ACCEPT | `apps/reader/tools/author/syntax.ts:811-814` (`modifiers > 0 && rest.startsWith(FENCE)`, `modifiers` counts labels, options, `@flag`, `x<N>` at :786); message `sections.ts:86-87`; architecture S-e (lines 95-98) | Message wording says "x<N> and @flag" for `[a] ::: x2` / `!justify ::: x2`, but the message itself ends with the `\:::` remedy, behaviour and wording are the plan's S-e verbatim, only a schema 3 book that writes verse text starting with `:::` after a modifier is hit. A wording change touches message, tests and README for no behavioural gain. |
| Q2 | QA | advisory -> low | REAL | ACCEPT | `syntax.ts:618-623` (a `:::` with `draft.open === null` gives `CLOSE_WITHOUT_OPEN_ERROR`); `---` ends the section via `endSection` (`syntax.ts:660-664`); architecture S-g (lines 104-110) | The `---` error is the root mistake and the file is refused either way (exit 1, no output). S-g promises only no extra "never closed" error, not a single error per mistake after a break; the second error points at the stray `:::` so it is accurate. Suppressing it needs new recovery state (a design decision), not worth it. |

Follow-up groups: none (nothing worth a new issue; at most 3 per PR, 0 used).

ASK-USER items: none.

FIX-NOW: none. The PR can go to Gate 3 with Q1 and Q2 recorded as accepted advisories.
