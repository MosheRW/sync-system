Issue: https://github.com/MosheRW/sync-system/issues/180

Follow-up to #176 / PR #178.

## Problem
QA and security reviews of PR #178 (reader fonts) passed with non-blocking findings. This chore closes them. Type: chore (no user-visible behaviour change; hardening, cleanup, docs).

## Acceptance criteria
### 1. Temp dir cleanup (`apps/reader/tools/fonts/build-fonts.ts`, `fail()`)
- [ ] A failed run (e.g. checksum mismatch) no longer leaves its temp work dir behind: `fail()` throws or sets the exit code so the `finally` cleanup runs.
- [ ] The process still exits non-zero with the same error message on failure.
- [ ] A test (or scripted check) covers a failing run and asserts the temp dir is removed.

### 2. Streaming download size cap (`build-fonts.ts`)
- [ ] The size cap is enforced while streaming; the download aborts as soon as the cap is exceeded, without buffering the whole body.
- [ ] Redirect refusal and SHA-256 verification (before parsing) are unchanged.
- [ ] A test covers an over-cap body (aborts, non-zero exit, no temp dir left).

### 3. Narrow CSP `style-src` in `READER_FONTS=google` mode (CONDITIONAL)
Advisory A1/L3 in `docs/issues/176/security.md`. Conditional on the architect's feasibility finding that CSP path matching works for the stylesheet `<link>` (no redirect issues).
- [ ] If feasible: `style-src` allows `https://fonts.googleapis.com/css2` instead of the whole origin; ADR 0034 gets an amendment note; literal CSP tests in the reader server headers tests and e2e are updated; Google mode still renders fonts.
- [ ] If not feasible: architect records why in `architecture.md`; the item is dropped with no code change.

### 4. Cosmetic
- [ ] PR #178 body updated: ADR 0034 shown as Accepted; the 12 chunk checkboxes ticked.
- [ ] `apps/reader/fonts/README.md` has one line noting the bundled Noto fonts have no `tnum` feature, but default digits are already equal-width (sans 400 = 576, sans 700 = 582, serif 400 = 559 units).

## Out of scope
Any other font or CSP change; changes to #177 / PR #179; new font families.

## Open questions
- Item 3 feasibility (architect to decide).
- Branch is based on `feat/176-reader-fonts` (PR #178 not yet merged); the PR for this issue should target that branch, or be retargeted to main once #178 merges.
