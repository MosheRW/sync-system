# Spec: #128 fix(release): run reader R2 checks without the npm packages dry run (follow-up to #77)

Issue: https://github.com/MosheRW/sync-system/issues/128
Path: fast. Type: fix. Follow-up to #77; related to #92. Folds in #100
(user decision at #100's Gate 2, 2026-12-01; see `docs/issues/100/`).

## Problem
`RELEASING.md` "Reader image release" step R2 runs the packages' step 2
block with `MODE=dry-run` and tells the maintainer to ignore the integrity
lines of the npm dry run. Since #92 that dry run fails whenever any npm
package changed since its last release, so R2 can never finish green
between package releases.

Seen on 2026-11-30 during the by-hand release `reader-v1.0.0` (8722bea):
everything reader-relevant passed (audit, lint, typecheck, all test suites
incl. apps/reader, build, smoke), but the final `pnpm release:dry-run`
failed with `local sha512-... differs from the published sha512-... of
@mosherw/sync-system-client@1.0.0`, because `packages/client` changed after
v1.0.0 without a version bump. The user accepted R2 as passed for
reader-v1.0.0.

#100 asked for R2 to explain that integrity-mismatch failure. Its architect
concluded #100 is superseded by #128 (`docs/issues/100/architecture.md`);
its remaining requirement is carried over as the last criterion below.

## Acceptance criteria
- [ ] R2 runs install, audit, lint, typecheck, tests with Redis, build and
      smoke without packing or comparing npm packages (e.g. a `MODE=check`,
      or a reader-specific block).
- [ ] R2 no longer tells the maintainer to ignore failing integrity lines.
- [ ] R2 finishes green when an npm package changed since its last release.
- [ ] The #92 guard still fails the packages release dry run (Phase A/B)
      for unreleased changes.
- [ ] Release-file tests cover the new R2 wording/mode.
- [ ] (from #100) Wherever the npm integrity check still runs for
      maintainers (R2 if any part of it remains, otherwise the packages dry
      run), `RELEASING.md` does not leave the integrity-mismatch failure
      unexplained: it says the local tarball is compared with the published
      `dist.integrity` for a version already on npm, that a mismatch fails
      the run, and what to do (bump the version or run on the released tag).
- [ ] The PR body contains both `Closes #128` and `Closes #100`.

## Out of scope
- Releasing the unreleased client changes (#129).
- Changing the #92 guard itself.
- The Node image bump dry run tripping the #92 guard on a new image digest
  (separate follow-up issue).
- `docs/roadmap.md`.

## Open questions
- none
