# Spec: #100 docs(release): explain integrity-mismatch failure in reader release step R2

Issue: https://github.com/MosheRW/sync-system/issues/100
Path: fast. Type: docs. Follow-up to #92 (PR #95, security advisory N1).

## Problem
Reader release step R2 in `RELEASING.md` ("Reader image release") runs the
packages' step 2 block with `MODE=dry-run`. Since #92, `release:dry-run`
compares the local tarball integrity with the published one when the version
is already on npm. A reader tag whose `packages/*` changed without a version
bump now fails with an integrity mismatch (not the old "cannot publish over"
error). The current R2 text says it "must finish green" and to "ignore the
integrity lines it prints", which does not explain this failure or what to do.

## Acceptance criteria
- [ ] R2 in `RELEASING.md` describes the integrity comparison (local tarball
      vs. the published one for a version already on npm) and the mismatch
      failure it causes when `packages/*` changed without a version bump.
- [ ] R2 says what to do on a mismatch (bump the package version, or check
      out the matching released tag), and no longer tells the maintainer to
      ignore the integrity lines without saying the run fails.
- [ ] Docs link check passes (and any existing release-file tests that pin
      R2 wording are updated and pass).

## Out of scope
- Changing how R2 runs (e.g. a separate `MODE=check` that skips packing):
  that is #128.
- Changing the #92 integrity guard itself.
- Releasing the unreleased `packages/client` changes (#129).
- `docs/roadmap.md`.

## Open questions / notes
- Overlap with #128 ("fix(release): run reader R2 checks without the npm
  packages dry run"): #128 says it must "reconcile or supersede" #100. If #128
  removes the npm dry run from R2, the mismatch can no longer happen in R2 and
  this docs note becomes moot. The architect judges whether #100 is
  superseded by #128 (close-as-superseded is the user's call), should be
  folded into #128, or ships first as an interim docs fix.
- Observed on 2026-11-30 during `reader-v1.0.0` (8722bea): R2's final
  `pnpm release:dry-run` failed on `@mosherw/sync-system-client@1.0.0`
  integrity; the user accepted R2 as passed for that release (see #128).
